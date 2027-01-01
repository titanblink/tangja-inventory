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
  FileSpreadsheet,
  X,
  Check,
  Smartphone,
  Monitor,
  Plus,
} from 'lucide-react';
import type {
  AppState,
  AutoSyncResult,
  MachineSlot,
  MachineType,
  SlotDailyAutoSyncPayload,
} from '../types';
import {
  computeBranchSlotStockMap,
  computeDayActiveCycleByMachine,
  computeDaySummary,
  computeDaySupplyByMachine,
  computeInventorySummaries,
  computeMonthMachineStats,
  detectAutoHealedCarryoverSlots,
  formatKRW,
  formatMachineLabel,
  formatNumber,
  getAllStores,
  getKnownProductNames,
  getPreviousDateStr,
  getSlotLiveMetrics,
  getSlotMixedProductsForDate,
  getSlotStockFromLogs,
  getWeekdayKo,
  isAuditAdjustmentLog,
  isBaselineTargetMachineType,
  lookupProductUnitPrice,
  normalizeProductName,
  parseSupplyTimeSlot,
  resolveSlotHistoryForDate,
  sortSupplyLogsChronologically,
  SUPPLY_SLOT_MEMOS,
} from '../utils/calculations';
import {
  parseTerminalRevenueExcel,
  type ParsedRevenueExcelResult,
} from '../utils/revenueExcelParser';
import { ImeTextInput } from './ImeTextInput';
import {
  LockerMinimap,
  type LockerMinimapSlotItem,
  type LockerZoneFilter,
} from './LockerMinimap';
import {
  MixedSlotItemsSection,
  type MixedSlotItemDraft,
  type MixedSlotResolvedItem,
} from './MixedSlotItemsSection';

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
  slotAlias?: string;
  unitPrice?: string;
  currentQty?: string;
  replenishQty?: string;
  replenishMorning?: string;
  replenishAfternoon?: string;
  replenishExtra?: string;
  dispenseQty?: string;
  initialQty?: string;
  parLevel?: string;
}

interface DailyDetailViewProps {
  state: AppState;
  dateStr: string;
  onBackToDiary: () => void;
  onSelectDate: (nextDate: string) => void;
  onUpdateMachineRevenue: (dateStr: string, machineId: number, amount: number) => void;
  onBulkUpdateMachineRevenues: (
    dateStr: string,
    revenuesByMachineId: Record<number, number>
  ) => void;
  onChangeMachineType: (machineId: number, newType: MachineType) => void;
  onUpdateSlotParLevel: (
    machineId: number,
    slotIndex: number,
    nextParLevel: number,
    dateStr?: string
  ) => void;
  onSyncSlotDailyEntry: (dateStr: string, payload: SlotDailyAutoSyncPayload) => AutoSyncResult;
  onRecallSlotToWarehouse: (
    dateStr: string,
    machineId: number,
    slotIndex: number,
    recallQty: number
  ) => void;
  onClearSlotProductName: (
    dateStr: string,
    machineId: number,
    slotIndex: number,
    options: {
      mode: 'name-only' | 'reset-with-recall';
      clearAlias: boolean;
      recallQty?: number;
    }
  ) => void;
  onRemoveMixedProduct: (
    dateStr: string,
    machineId: number,
    slotIndex: number,
    productName: string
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
  onBulkUpdateMachineRevenues,
  onChangeMachineType,
  onUpdateSlotParLevel,
  onSyncSlotDailyEntry,
  onRecallSlotToWarehouse,
  onClearSlotProductName,
  onRemoveMixedProduct,
  onDeleteSupplyLog,
  onResetDayAmounts,
  onUpdateDailyNote,
  onOpenInventoryForDate,
}) => {
  const [showInactive, setShowInactive] = useState(false);
  const [showMonthlyCumulative, setShowMonthlyCumulative] = useState<boolean>(() => {
    try {
      const saved = window.localStorage.getItem('cranenote:showMonthlyCumulative');
      return saved === null ? true : saved === '1';
    } catch {
      return true;
    }
  });
  const [viewportWidth, setViewportWidth] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1440
  );
  const [fieldModePref, setFieldModePref] = useState<'auto' | 'field' | 'pc'>(() => {
    try {
      const saved = window.localStorage.getItem('cranenote:fieldModePref');
      if (saved === 'field' || saved === 'pc' || saved === 'auto') return saved;
      return 'auto';
    } catch {
      return 'auto';
    }
  });
  const [mobileSheetOpen, setMobileSheetOpen] = useState<boolean>(false);
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const [carryoverBannerDismissedKey, setCarryoverBannerDismissedKey] = useState<string>('');
  const revenueExcelInputRef = useRef<HTMLInputElement | null>(null);
  const [revenueImportPreview, setRevenueImportPreview] =
    useState<ParsedRevenueExcelResult | null>(null);
  const [revenueImportError, setRevenueImportError] = useState<string | null>(null);
  const [revenueImportLoading, setRevenueImportLoading] = useState(false);
  const [recallModal, setRecallModal] = useState<{
    machineId: number;
    machineLabel: string;
    slotIndex: number;
    productName: string;
    currentSlotQty: number;
    currentWarehouseQty: number;
  } | null>(null);
  const [recallQtyInput, setRecallQtyInput] = useState<string>('0');
  const [clearProductModal, setClearProductModal] = useState<{
    machineId: number;
    machineLabel: string;
    slotIndex: number;
    productName: string;
    slotAlias: string;
    currentSlotQty: number;
    dayLogsCount: number;
    hasEarlierCarryover: boolean;
  } | null>(null);
  const [clearAliasChecked, setClearAliasChecked] = useState<boolean>(true);
  const [clearRecallQtyInput, setClearRecallQtyInput] = useState<string>('0');
  const [undoClearToast, setUndoClearToast] = useState<{
    machineId: number;
    slotIndex: number;
    previousProductName: string;
    previousSlotAlias: string;
  } | null>(null);
  const undoClearTimerRef = useRef<number | null>(null);
  const [lockerFeedbackToast, setLockerFeedbackToast] = useState<string | null>(null);
  const lockerFeedbackTimerRef = useRef<number | null>(null);
  const showLockerFeedback = (msg: string) => {
    if (lockerFeedbackTimerRef.current !== null) {
      window.clearTimeout(lockerFeedbackTimerRef.current);
    }
    setLockerFeedbackToast(msg);
    lockerFeedbackTimerRef.current = window.setTimeout(() => {
      setLockerFeedbackToast(null);
      lockerFeedbackTimerRef.current = null;
    }, 3500);
  };
  const [parDrafts, setParDrafts] = useState<Record<string, string>>({});
  const [slotDrafts, setSlotDrafts] = useState<Record<string, SlotDraft>>({});
  const [slotErrors, setSlotErrors] = useState<Record<string, string>>({});
  // Remembers slots where user explicitly typed morning count === 전일 잔여 (so UI shows that number instead of reverting to blank)
  const [sameCountCheckedMap, setSameCountCheckedMap] = useState<Record<string, string>>({});
  // Mixed-product (2+ items inside a single 1종/4종 slot) local draft state
  const [mixedDrafts, setMixedDrafts] = useState<Record<string, MixedSlotItemDraft>>({});
  const [mixedErrors, setMixedErrors] = useState<Record<string, string>>({});
  const [mixedNewRowsBySlot, setMixedNewRowsBySlot] = useState<Record<string, string[]>>({});
  const mixedDraftsRef = useRef<Record<string, MixedSlotItemDraft>>({});
  const mixedTimersRef = useRef<Record<string, number>>({});
  const mixedSeqRef = useRef(0);
  const mixedRowIdMapRef = useRef<Record<string, string>>({});
  const focusedMixedKeyRef = useRef<string | null>(null);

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
  const [lockerZoneFilter, setLockerZoneFilter] = useState<LockerZoneFilter>('all');

  const summary = computeDaySummary(dateStr, state);
  const record = state.dailyRecords[dateStr];
  const supplyLogs = record?.supplyLogs ?? [];
  const machineRevenues = record?.machineRevenues ?? {};
  const knownProducts = useMemo(() => getKnownProductNames(state), [state]);
  const { products: inventoryProducts } = useMemo(
    () => computeInventorySummaries(state),
    [state]
  );

  const activeBranch = useMemo(() => {
    const allStores = getAllStores(state);
    const activeId = state.activeStoreId || allStores[0]?.id || 'primary';
    return allStores.find((b) => b.id === activeId) ?? allStores[0];
  }, [state]);

  const branchSlotStockMap = useMemo(
    () => computeBranchSlotStockMap(activeBranch, dateStr),
    [activeBranch, dateStr]
  );

  const getSlotUnifiedStock = (
    machineId: number,
    slot: MachineSlot,
    overrideProductName?: string
  ): number => {
    const resolvedName =
      overrideProductName !== undefined
        ? overrideProductName
        : resolveSlotHistoryForDate(slot, machineId, activeBranch.dailyRecords, dateStr)
            .productName;
    return getSlotStockFromLogs(branchSlotStockMap, machineId, slot.slotIndex, resolvedName);
  };

  const selectedMachine =
    state.machines.find((m) => m.id === selectedMachineId) ?? state.machines[0];

  const storeScopeKey = state.activeStoreId || 'primary';
  const carryoverBannerKey = `${storeScopeKey}::${dateStr}`;
  const autoHealedSlots = useMemo(
    () => detectAutoHealedCarryoverSlots(activeBranch, dateStr),
    [activeBranch, dateStr]
  );
  const getParDraftKey = (machineId: number, slotIndex: number) =>
    `${storeScopeKey}::${dateStr}::${machineId}::${slotIndex}`;
  const getSlotScopeKey = (machineId: number, slotIndex: number) =>
    `${storeScopeKey}::${dateStr}::${machineId}::${slotIndex}`;

  const dayLogsBySlotProduct = useMemo(() => {
    const map = new Map<
      string,
      {
        initialQty: number;
        supplyQty: number;
        supplyMorning: number;
        supplyAfternoon: number;
        supplyExtra: number;
        supplyUnlabeled: number;
        dispenseQty: number;
        auditNet: number;
      }
    >();
    const activeKeysBySlot = new Map<string, Set<string>>();

    for (const log of sortSupplyLogsChronologically(supplyLogs)) {
      if (log.isMixed) continue;
      const slotPrefix = `${log.machineId}::${log.slotIndex}`;
      if (log.type === 'recall' || log.type === 'return') {
        const existingKeys = activeKeysBySlot.get(slotPrefix);
        if (existingKeys) {
          for (const fullKey of existingKeys) {
            map.delete(fullKey);
          }
          existingKeys.clear();
        }
        continue;
      }
      // A new non-audit [초기 세팅] establishes a fresh Reset Point for this slot
      if (log.type === 'initial' && !isAuditAdjustmentLog(log)) {
        const existingKeys = activeKeysBySlot.get(slotPrefix);
        if (existingKeys) {
          for (const fullKey of existingKeys) {
            map.delete(fullKey);
          }
          existingKeys.clear();
        }
      }
      const prodKey = normalizeProductName(log.productName || '').toLowerCase();
      const fullKey = `${slotPrefix}::${prodKey}`;
      let keySet = activeKeysBySlot.get(slotPrefix);
      if (!keySet) {
        keySet = new Set<string>();
        activeKeysBySlot.set(slotPrefix, keySet);
      }
      keySet.add(fullKey);

      const prev = map.get(fullKey) ?? {
        initialQty: 0,
        supplyQty: 0,
        supplyMorning: 0,
        supplyAfternoon: 0,
        supplyExtra: 0,
        supplyUnlabeled: 0,
        dispenseQty: 0,
        auditNet: 0,
      };
      const qty = Math.max(0, Math.round(Number(log.quantity) || 0));
      if (isAuditAdjustmentLog(log)) {
        const delta = log.type === 'dispense' ? -qty : qty;
        map.set(fullKey, { ...prev, auditNet: prev.auditNet + delta });
      } else if (log.type === 'initial') {
        map.set(fullKey, { ...prev, initialQty: qty });
      } else if (log.type === 'dispense') {
        map.set(fullKey, { ...prev, dispenseQty: prev.dispenseQty + qty });
      } else if (!log.type || log.type === 'supply') {
        const timeSlot = parseSupplyTimeSlot(log);
        map.set(fullKey, {
          ...prev,
          supplyQty: prev.supplyQty + qty,
          supplyMorning: prev.supplyMorning + (timeSlot === 'morning' ? qty : 0),
          supplyAfternoon: prev.supplyAfternoon + (timeSlot === 'afternoon' ? qty : 0),
          supplyExtra: prev.supplyExtra + (timeSlot === 'extra' ? qty : 0),
          supplyUnlabeled: prev.supplyUnlabeled + (timeSlot === null ? qty : 0),
        });
      }
    }
    return map;
  }, [supplyLogs]);

  const mixedDayLogsBySlotProduct = useMemo(() => {
    const map = new Map<
      string,
      {
        initialQty: number;
        supplyQty: number;
        supplyMorning: number;
        supplyAfternoon: number;
        supplyExtra: number;
        supplyUnlabeled: number;
        dispenseQty: number;
        auditNet: number;
        hasAuditLog: boolean;
      }
    >();
    for (const log of sortSupplyLogsChronologically(supplyLogs)) {
      if (!log.isMixed) continue;
      const prodKey = normalizeProductName(log.productName || '').toLowerCase();
      if (!prodKey) continue;
      const fullKey = `${log.machineId}::${log.slotIndex}::${prodKey}`;
      if (log.type === 'recall' || log.type === 'return') {
        map.delete(fullKey);
        continue;
      }
      const prev = map.get(fullKey) ?? {
        initialQty: 0,
        supplyQty: 0,
        supplyMorning: 0,
        supplyAfternoon: 0,
        supplyExtra: 0,
        supplyUnlabeled: 0,
        dispenseQty: 0,
        auditNet: 0,
        hasAuditLog: false,
      };
      const qty = Math.max(0, Math.round(Number(log.quantity) || 0));
      if (isAuditAdjustmentLog(log)) {
        const delta = log.type === 'dispense' ? -qty : qty;
        map.set(fullKey, {
          ...prev,
          auditNet: prev.auditNet + delta,
          hasAuditLog: true,
        });
      } else if (log.type === 'initial') {
        map.set(fullKey, { ...prev, initialQty: qty });
      } else if (log.type === 'dispense') {
        map.set(fullKey, { ...prev, dispenseQty: prev.dispenseQty + qty });
      } else if (!log.type || log.type === 'supply') {
        const timeSlot = parseSupplyTimeSlot(log);
        map.set(fullKey, {
          ...prev,
          supplyQty: prev.supplyQty + qty,
          supplyMorning: prev.supplyMorning + (timeSlot === 'morning' ? qty : 0),
          supplyAfternoon: prev.supplyAfternoon + (timeSlot === 'afternoon' ? qty : 0),
          supplyExtra: prev.supplyExtra + (timeSlot === 'extra' ? qty : 0),
          supplyUnlabeled: prev.supplyUnlabeled + (timeSlot === null ? qty : 0),
        });
      }
    }
    return map;
  }, [supplyLogs]);

  const getSlotDayLogs = (
    machineId: number,
    slotIndex: number,
    productName: string
  ): {
    initialQty: number;
    supplyQty: number;
    supplyMorning: number;
    supplyAfternoon: number;
    supplyExtra: number;
    supplyUnlabeled: number;
    dispenseQty: number;
    auditNet: number;
  } => {
    const cleanKey = normalizeProductName(productName).toLowerCase();
    const placeholderKey = `${machineId}번(${slotIndex}칸) 제품`.toLowerCase();
    const primary = cleanKey
      ? dayLogsBySlotProduct.get(`${machineId}::${slotIndex}::${cleanKey}`)
      : undefined;
    const placeholder = dayLogsBySlotProduct.get(
      `${machineId}::${slotIndex}::${placeholderKey}`
    );
    return (
      primary ??
      placeholder ?? {
        initialQty: 0,
        supplyQty: 0,
        supplyMorning: 0,
        supplyAfternoon: 0,
        supplyExtra: 0,
        supplyUnlabeled: 0,
        dispenseQty: 0,
        auditNet: 0,
      }
    );
  };

  const slotDraftsRef = useRef<Record<string, SlotDraft>>({});
  const parDraftsRef = useRef<Record<string, string>>({});
  const timersRef = useRef<Record<string, number>>({});
  const parTimersRef = useRef<Record<string, number>>({});
  const latestContextRef = useRef({
    dateStr,
    storeScopeKey,
    state,
    panelTab,
    dayLogsBySlotProduct,
    mixedDayLogsBySlotProduct,
    onSyncSlotDailyEntry,
    onUpdateSlotParLevel,
    onRemoveMixedProduct,
  });
  latestContextRef.current = {
    dateStr,
    storeScopeKey,
    state,
    panelTab,
    dayLogsBySlotProduct,
    mixedDayLogsBySlotProduct,
    onSyncSlotDailyEntry,
    onUpdateSlotParLevel,
    onRemoveMixedProduct,
  };

  const clearAllPendingDraftsAndTimers = () => {
    for (const id of Object.values(timersRef.current)) {
      window.clearTimeout(id);
    }
    for (const id of Object.values(parTimersRef.current)) {
      window.clearTimeout(id);
    }
    for (const id of Object.values(mixedTimersRef.current)) {
      window.clearTimeout(id);
    }
    timersRef.current = {};
    parTimersRef.current = {};
    mixedTimersRef.current = {};
    slotDraftsRef.current = {};
    parDraftsRef.current = {};
    mixedDraftsRef.current = {};
    mixedRowIdMapRef.current = {};
    focusedMixedKeyRef.current = null;
    setSlotDrafts({});
    setSlotErrors({});
    setParDrafts({});
    setMixedDrafts({});
    setMixedErrors({});
    setMixedNewRowsBySlot({});
    setSameCountCheckedMap({});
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
      for (const id of Object.values(mixedTimersRef.current)) {
        window.clearTimeout(id);
      }
      timersRef.current = {};
      parTimersRef.current = {};
      mixedTimersRef.current = {};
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
    setSameCountCheckedMap((prev) => {
      if (!(key in prev)) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  const flushParSync = (machineId: number, slotIndex: number) => {
    const ctx = latestContextRef.current;
    const parKey = `${ctx.storeScopeKey}::${ctx.dateStr}::${machineId}::${slotIndex}`;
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
    ctx.onUpdateSlotParLevel(machineId, slotIndex, nextPar, ctx.dateStr);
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

    const hasValidCurrentQty =
      currentDraft.currentQty !== undefined && currentDraft.currentQty.trim() !== '';
    const hasSupplyBreakdownDraft =
      currentDraft.replenishMorning !== undefined ||
      currentDraft.replenishAfternoon !== undefined ||
      currentDraft.replenishExtra !== undefined;
    const hasOtherChanges =
      currentDraft.productName !== undefined ||
      currentDraft.slotAlias !== undefined ||
      currentDraft.unitPrice !== undefined ||
      currentDraft.replenishQty !== undefined ||
      hasSupplyBreakdownDraft ||
      currentDraft.dispenseQty !== undefined ||
      currentDraft.initialQty !== undefined ||
      currentDraft.parLevel !== undefined;

    if (!hasValidCurrentQty && !hasOtherChanges) {
      setSlotDrafts((prev) => {
        if (!(key in prev)) return prev;
        const next = { ...prev };
        delete next[key];
        return next;
      });
      return;
    }

    const dateHistory = resolveSlotHistoryForDate(
      slot,
      machineId,
      ctx.state.dailyRecords,
      ctx.dateStr
    );
    const productName =
      currentDraft.productName !== undefined
        ? currentDraft.productName
        : dateHistory.productName;
    const cleanName = productName.trim();

    const hasPositiveQtyInput =
      (currentDraft.initialQty !== undefined &&
        Math.max(0, Math.round(Number(currentDraft.initialQty) || 0)) > 0) ||
      (currentDraft.replenishQty !== undefined &&
        Math.max(0, Math.round(Number(currentDraft.replenishQty) || 0)) > 0) ||
      (currentDraft.replenishMorning !== undefined &&
        Math.max(0, Math.round(Number(currentDraft.replenishMorning) || 0)) > 0) ||
      (currentDraft.replenishAfternoon !== undefined &&
        Math.max(0, Math.round(Number(currentDraft.replenishAfternoon) || 0)) > 0) ||
      (currentDraft.replenishExtra !== undefined &&
        Math.max(0, Math.round(Number(currentDraft.replenishExtra) || 0)) > 0) ||
      (currentDraft.dispenseQty !== undefined &&
        Math.max(0, Math.round(Number(currentDraft.dispenseQty) || 0)) > 0) ||
      (currentDraft.currentQty !== undefined &&
        Math.max(0, Math.round(Number(currentDraft.currentQty) || 0)) > 0);

    const hasNonInitialQtyDraft =
      hasValidCurrentQty ||
      currentDraft.replenishQty !== undefined ||
      hasSupplyBreakdownDraft ||
      currentDraft.dispenseQty !== undefined ||
      currentDraft.parLevel !== undefined;

    const draftInitialNum =
      currentDraft.initialQty !== undefined && currentDraft.initialQty.trim() !== ''
        ? Math.max(0, Math.round(Number(currentDraft.initialQty) || 0))
        : null;

    // Look up saved initialQty for this slot/product in current day logs
    const guardCleanKey = normalizeProductName(cleanName || dateHistory.productName).toLowerCase();
    const guardPlaceholderKey = `${machineId}번(${slotIndex}칸) 제품`.toLowerCase();
    const savedForGuard =
      (guardCleanKey
        ? ctx.dayLogsBySlotProduct.get(`${machineId}::${slotIndex}::${guardCleanKey}`)
        : undefined) ??
      ctx.dayLogsBySlotProduct.get(`${machineId}::${slotIndex}::${guardPlaceholderKey}`);
    const savedInitialQtyForGuard = savedForGuard?.initialQty ?? 0;

    // Protect [초기 세팅] draft (productName + auto-matched unitPrice) when no positive initialQty has been entered yet
    // and there is no existing saved initial log to update/clear.
    if (
      ctx.panelTab === 'initial' &&
      !hasNonInitialQtyDraft &&
      savedInitialQtyForGuard === 0 &&
      (draftInitialNum === null || draftInitialNum === 0) &&
      (currentDraft.productName !== undefined ||
        currentDraft.slotAlias !== undefined ||
        currentDraft.unitPrice !== undefined ||
        currentDraft.initialQty !== undefined)
    ) {
      slotDraftsRef.current[key] = currentDraft;
      setSlotDrafts((prev) => ({ ...prev, [key]: currentDraft }));
      return;
    }

    if (!cleanName && hasPositiveQtyInput) {
      slotDraftsRef.current[key] = currentDraft;
      setSlotDrafts((prev) => ({ ...prev, [key]: currentDraft }));
      setSlotErrors((prev) => ({
        ...prev,
        [key]: '제품명을 입력하면 자동으로 저장됩니다.',
      }));
      return;
    }

    // Protect manual backspace to "" on a slot that still has a saved productName
    // so blur/auto-save never snaps it back to the old typo (e.g. "키").
    if (
      currentDraft.productName !== undefined &&
      !cleanName &&
      dateHistory.productName.trim() !== '' &&
      !hasPositiveQtyInput
    ) {
      slotDraftsRef.current[key] = currentDraft;
      setSlotDrafts((prev) => ({ ...prev, [key]: currentDraft }));
      return;
    }

    const autoPrice = cleanName ? lookupProductUnitPrice(cleanName, ctx.state) : null;
    const unitPrice =
      currentDraft.unitPrice !== undefined && currentDraft.unitPrice !== ''
        ? Math.max(0, Math.round(Number(currentDraft.unitPrice) || 0))
        : autoPrice !== null
          ? autoPrice
          : dateHistory.unitPrice || 0;

    let syncCurrentQty: number | undefined;
    if (hasValidCurrentQty) {
      const countedQtyVal = Math.max(0, Math.round(Number(currentDraft.currentQty) || 0));
      const allStoresCtx = getAllStores(ctx.state);
      const activeIdCtx = ctx.state.activeStoreId || allStoresCtx[0]?.id || 'primary';
      const activeBranchCtx = allStoresCtx.find((b) => b.id === activeIdCtx) ?? allStoresCtx[0];
      const ctxStockMap = computeBranchSlotStockMap(activeBranchCtx, ctx.dateStr);
      const ctxSlotStock = cleanName
        ? getSlotStockFromLogs(ctxStockMap, machineId, slotIndex, cleanName)
        : 0;
      const ctxLogs = ctx.state.dailyRecords[ctx.dateStr]?.supplyLogs ?? [];
      const ctxCleanKey = normalizeProductName(cleanName).toLowerCase();
      const ctxPlaceholderKey = `${machineId}번(${slotIndex}칸) 제품`.toLowerCase();
      let ctxResetIdx = -1;
      for (let i = ctxLogs.length - 1; i >= 0; i--) {
        const l = ctxLogs[i];
        if (
          !l.isMixed &&
          l.machineId === machineId &&
          l.slotIndex === slotIndex &&
          (l.type === 'recall' || l.type === 'return')
        ) {
          ctxResetIdx = i;
          break;
        }
      }
      let ctxSupply = 0;
      let ctxDispense = 0;
      let ctxAuditNet = 0;
      for (let i = ctxResetIdx + 1; i < ctxLogs.length; i++) {
        const l = ctxLogs[i];
        if (l.isMixed) continue;
        if (l.machineId !== machineId || l.slotIndex !== slotIndex) continue;
        if (l.type === 'recall' || l.type === 'return') continue;
        const lk = normalizeProductName(l.productName || '').toLowerCase();
        if (ctxCleanKey && lk !== ctxCleanKey && lk !== ctxPlaceholderKey) continue;
        const q = Math.max(0, Math.round(Number(l.quantity) || 0));
        if (isAuditAdjustmentLog(l)) {
          ctxAuditNet += l.type === 'dispense' ? -q : q;
        } else if (l.type === 'dispense') {
          ctxDispense += q;
        } else if (!l.type || l.type === 'supply') {
          ctxSupply += q;
        }
      }
      const ctxPreAuditStarting = Math.max(
        0,
        ctxSlotStock - ctxAuditNet - ctxSupply + ctxDispense
      );
      // Physical count <= 전일 잔여 is fully recorded via dispenseQty (avoid double subtraction)
      syncCurrentQty = Math.max(ctxPreAuditStarting, countedQtyVal);
    }

    let supplyBreakdownPayload:
      | { morning: number; afternoon: number; extra: number }
      | undefined;
    if (hasSupplyBreakdownDraft) {
      const ctxLogs = ctx.state.dailyRecords[ctx.dateStr]?.supplyLogs ?? [];
      const ctxCleanKey = normalizeProductName(cleanName).toLowerCase();
      const ctxPlaceholderKey = `${machineId}번(${slotIndex}칸) 제품`.toLowerCase();
      let ctxResetIdx = -1;
      for (let i = ctxLogs.length - 1; i >= 0; i--) {
        const l = ctxLogs[i];
        if (
          !l.isMixed &&
          l.machineId === machineId &&
          l.slotIndex === slotIndex &&
          (l.type === 'recall' || l.type === 'return')
        ) {
          ctxResetIdx = i;
          break;
        }
      }
      let prevMorning = 0;
      let prevAfternoon = 0;
      let prevExtra = 0;
      let prevUnlabeled = 0;
      for (let i = ctxResetIdx + 1; i < ctxLogs.length; i++) {
        const l = ctxLogs[i];
        if (l.isMixed) continue;
        if (l.machineId !== machineId || l.slotIndex !== slotIndex) continue;
        if (l.type === 'recall' || l.type === 'return') continue;
        if (isAuditAdjustmentLog(l)) continue;
        if (l.type && l.type !== 'supply') continue;
        const lk = normalizeProductName(l.productName || '').toLowerCase();
        if (ctxCleanKey && lk !== ctxCleanKey && lk !== ctxPlaceholderKey) continue;
        const q = Math.max(0, Math.round(Number(l.quantity) || 0));
        const ts = parseSupplyTimeSlot(l);
        if (ts === 'morning') prevMorning += q;
        else if (ts === 'afternoon') prevAfternoon += q;
        else if (ts === 'extra') prevExtra += q;
        else prevUnlabeled += q;
      }
      const nextMorning =
        currentDraft.replenishMorning !== undefined
          ? Math.max(0, Math.round(Number(currentDraft.replenishMorning) || 0))
          : prevMorning + prevUnlabeled;
      const nextAfternoon =
        currentDraft.replenishAfternoon !== undefined
          ? Math.max(0, Math.round(Number(currentDraft.replenishAfternoon) || 0))
          : prevAfternoon;
      const nextExtra =
        currentDraft.replenishExtra !== undefined
          ? Math.max(0, Math.round(Number(currentDraft.replenishExtra) || 0))
          : prevExtra;
      supplyBreakdownPayload = {
        morning: nextMorning,
        afternoon: nextAfternoon,
        extra: nextExtra,
      };
    }

    const payload: SlotDailyAutoSyncPayload = {
      machineId,
      slotIndex,
      productName,
      unitPrice,
      ...(currentDraft.slotAlias !== undefined
        ? { slotAlias: currentDraft.slotAlias }
        : {}),
      ...(syncCurrentQty !== undefined ? { currentQty: syncCurrentQty } : {}),
      ...(supplyBreakdownPayload !== undefined
        ? {
            supplyBreakdown: supplyBreakdownPayload,
            replenishQty:
              supplyBreakdownPayload.morning +
              supplyBreakdownPayload.afternoon +
              supplyBreakdownPayload.extra,
          }
        : currentDraft.replenishQty !== undefined
          ? { replenishQty: Math.max(0, Math.round(Number(currentDraft.replenishQty) || 0)) }
          : {}),
      ...(currentDraft.dispenseQty !== undefined
        ? { dispenseQty: Math.max(0, Math.round(Number(currentDraft.dispenseQty) || 0)) }
        : {}),
      ...(currentDraft.initialQty !== undefined
        ? { initialQty: Math.max(0, Math.round(Number(currentDraft.initialQty) || 0)) }
        : {}),
      ...(currentDraft.parLevel !== undefined
        ? { parLevel: Math.max(0, Math.round(Number(currentDraft.parLevel) || 0)) }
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

  const flushMixedItemSync = (
    fullItemKey: string,
    options?: { keepDraftIfFocused?: boolean }
  ) => {
    if (mixedTimersRef.current[fullItemKey] !== undefined) {
      window.clearTimeout(mixedTimersRef.current[fullItemKey]);
      delete mixedTimersRef.current[fullItemKey];
    }
    const currentDraft = mixedDraftsRef.current[fullItemKey];
    if (!currentDraft) return;

    const shouldKeepDraft = Boolean(
      options?.keepDraftIfFocused && focusedMixedKeyRef.current === fullItemKey
    );

    const ctx = latestContextRef.current;
    const prefix = `${ctx.storeScopeKey}::${ctx.dateStr}::`;
    if (!fullItemKey.startsWith(prefix)) {
      if (!shouldKeepDraft) delete mixedDraftsRef.current[fullItemKey];
      return;
    }
    const rest = fullItemKey.slice(prefix.length).split('::');
    const machineId = Number(rest[0]);
    const slotIndex = Number(rest[1]);
    const rawItemId = rest.slice(2).join('::');
    if (!Number.isFinite(machineId) || !Number.isFinite(slotIndex)) {
      if (!shouldKeepDraft) delete mixedDraftsRef.current[fullItemKey];
      return;
    }

    const isPersistedKey = rawItemId.startsWith('p:');
    const persistedName = isPersistedKey ? rawItemId.slice(2) : '';
    const productName =
      currentDraft.productName !== undefined ? currentDraft.productName : persistedName;
    const cleanName = normalizeProductName(productName);
    const hasPositiveQty =
      (currentDraft.initialQty !== undefined && Number(currentDraft.initialQty) > 0) ||
      (currentDraft.dispenseQty !== undefined && Number(currentDraft.dispenseQty) > 0) ||
      (currentDraft.replenishMorning !== undefined && Number(currentDraft.replenishMorning) > 0) ||
      (currentDraft.replenishAfternoon !== undefined && Number(currentDraft.replenishAfternoon) > 0) ||
      (currentDraft.replenishExtra !== undefined && Number(currentDraft.replenishExtra) > 0);
    const hasAnyQtyDraft =
      currentDraft.initialQty !== undefined ||
      currentDraft.dispenseQty !== undefined ||
      currentDraft.currentQty !== undefined ||
      currentDraft.replenishMorning !== undefined ||
      currentDraft.replenishAfternoon !== undefined ||
      currentDraft.replenishExtra !== undefined;

    if (!cleanName) {
      if (hasPositiveQty) {
        setMixedErrors((prev) => ({
          ...prev,
          [fullItemKey]: '혼합 제품명을 먼저 입력해주세요.',
        }));
      }
      return;
    }

    const nameKey = cleanName.toLowerCase();
    const saved = ctx.mixedDayLogsBySlotProduct.get(
      `${machineId}::${slotIndex}::${nameKey}`
    ) ?? {
      initialQty: 0,
      supplyQty: 0,
      supplyMorning: 0,
      supplyAfternoon: 0,
      supplyExtra: 0,
      supplyUnlabeled: 0,
      dispenseQty: 0,
      auditNet: 0,
      hasAuditLog: false,
    };

    if (
      ctx.panelTab === 'initial' &&
      saved.initialQty === 0 &&
      (currentDraft.initialQty === undefined ||
        currentDraft.initialQty.trim() === '' ||
        Number(currentDraft.initialQty) === 0) &&
      !hasPositiveQty
    ) {
      return;
    }

    if (!isPersistedKey && !hasAnyQtyDraft) {
      return;
    }

    const autoPrice = lookupProductUnitPrice(cleanName, ctx.state);
    const unitPrice =
      currentDraft.unitPrice !== undefined && currentDraft.unitPrice !== ''
        ? Math.max(0, Math.round(Number(currentDraft.unitPrice) || 0))
        : autoPrice !== null
          ? autoPrice
          : 0;

    let syncCurrentQty: number | undefined;
    let auditConfirmed = false;
    let clearEmptyAudit = false;
    if (currentDraft.currentQty !== undefined) {
      if (currentDraft.currentQty.trim() !== '') {
        const parsed = Number(currentDraft.currentQty);
        if (Number.isFinite(parsed)) {
          // Pass raw counted qty; App.tsx clamps against the freshest preAuditStartingStock
          syncCurrentQty = Math.max(0, Math.round(parsed));
          auditConfirmed = true;
        }
      } else if (
        currentDraft.dispenseQty === undefined &&
        saved.hasAuditLog &&
        saved.dispenseQty === 0 &&
        saved.auditNet === 0
      ) {
        clearEmptyAudit = true;
      }
    }

    const hasSupplyBreakdownDraft =
      currentDraft.replenishMorning !== undefined ||
      currentDraft.replenishAfternoon !== undefined ||
      currentDraft.replenishExtra !== undefined;
    let supplyBreakdown: { morning: number; afternoon: number; extra: number } | undefined;
    if (hasSupplyBreakdownDraft) {
      const morning =
        currentDraft.replenishMorning !== undefined
          ? Math.max(0, Math.round(Number(currentDraft.replenishMorning) || 0))
          : saved.supplyMorning + saved.supplyUnlabeled;
      const afternoon =
        currentDraft.replenishAfternoon !== undefined
          ? Math.max(0, Math.round(Number(currentDraft.replenishAfternoon) || 0))
          : saved.supplyAfternoon;
      const extra =
        currentDraft.replenishExtra !== undefined
          ? Math.max(0, Math.round(Number(currentDraft.replenishExtra) || 0))
          : saved.supplyExtra;
      supplyBreakdown = { morning, afternoon, extra };
    }

    const result = ctx.onSyncSlotDailyEntry(ctx.dateStr, {
      machineId,
      slotIndex,
      productName: cleanName,
      unitPrice,
      isMixedItem: true,
      ...(auditConfirmed ? { auditConfirmed: true } : {}),
      ...(clearEmptyAudit ? { clearEmptyAudit: true } : {}),
      ...(syncCurrentQty !== undefined ? { currentQty: syncCurrentQty } : {}),
      ...(supplyBreakdown !== undefined
        ? {
            supplyBreakdown,
            replenishQty:
              supplyBreakdown.morning +
              supplyBreakdown.afternoon +
              supplyBreakdown.extra,
          }
        : {}),
      ...(currentDraft.dispenseQty !== undefined
        ? { dispenseQty: Math.max(0, Math.round(Number(currentDraft.dispenseQty) || 0)) }
        : {}),
      ...(currentDraft.initialQty !== undefined
        ? { initialQty: Math.max(0, Math.round(Number(currentDraft.initialQty) || 0)) }
        : {}),
    });

    if (!result.ok) {
      setMixedErrors((prev) => ({
        ...prev,
        [fullItemKey]: result.error || '혼합 제품 저장에 실패했습니다.',
      }));
      return;
    }

    setMixedErrors((prev) => {
      if (!(fullItemKey in prev)) return prev;
      const next = { ...prev };
      delete next[fullItemKey];
      return next;
    });

    const slotKey = `${ctx.storeScopeKey}::${ctx.dateStr}::${machineId}::${slotIndex}`;
    const stableAuditKey = `${slotKey}::p:${nameKey}`;

    if (!isPersistedKey && cleanName) {
      mixedRowIdMapRef.current[stableAuditKey] = rawItemId;
      setSameCountCheckedMap((prev) => {
        if (!(fullItemKey in prev)) return prev;
        const val = prev[fullItemKey];
        const next = { ...prev, [stableAuditKey]: val };
        delete next[fullItemKey];
        return next;
      });
    }

    // Keep local draft intact while the user is still focused on this card to prevent value flicker
    if (shouldKeepDraft) {
      return;
    }

    if (mixedDraftsRef.current[fullItemKey] === currentDraft) {
      delete mixedDraftsRef.current[fullItemKey];
      setMixedDrafts((prev) => {
        if (!(fullItemKey in prev)) return prev;
        const next = { ...prev };
        delete next[fullItemKey];
        return next;
      });
    }

    if (!isPersistedKey && mixedDraftsRef.current[fullItemKey] === undefined) {
      setMixedNewRowsBySlot((prev) => {
        const list = prev[slotKey];
        if (!list) return prev;
        const filtered = list.filter((id) => id !== rawItemId);
        const next = { ...prev };
        if (filtered.length > 0) next[slotKey] = filtered;
        else delete next[slotKey];
        return next;
      });
    }
  };

  const scheduleMixedItemSync = (
    fullItemKey: string,
    patch: Partial<MixedSlotItemDraft>,
    options?: { skipDebounce?: boolean; immediate?: boolean }
  ) => {
    const nextDraft: MixedSlotItemDraft = {
      ...(mixedDraftsRef.current[fullItemKey] ?? {}),
      ...patch,
    };
    mixedDraftsRef.current[fullItemKey] = nextDraft;
    setMixedDrafts((prev) => ({ ...prev, [fullItemKey]: nextDraft }));
    setMixedErrors((prev) => {
      if (!(fullItemKey in prev)) return prev;
      const next = { ...prev };
      delete next[fullItemKey];
      return next;
    });

    if (mixedTimersRef.current[fullItemKey] !== undefined) {
      window.clearTimeout(mixedTimersRef.current[fullItemKey]);
      delete mixedTimersRef.current[fullItemKey];
    }

    if (options?.immediate) {
      flushMixedItemSync(fullItemKey);
      return;
    }
    if (!options?.skipDebounce) {
      mixedTimersRef.current[fullItemKey] = window.setTimeout(() => {
        flushMixedItemSync(fullItemKey, { keepDraftIfFocused: true });
      }, 500);
    }
  };

  const handleMixedFocusField = (itemKey: string) => {
    focusedMixedKeyRef.current = itemKey;
  };

  const handleMixedBlurField = (itemKey: string) => {
    if (focusedMixedKeyRef.current === itemKey) {
      focusedMixedKeyRef.current = null;
    }
    flushMixedItemSync(itemKey, { keepDraftIfFocused: false });
  };

  const handleMixedMorningAuditChange = (item: MixedSlotResolvedItem, raw: string) => {
    const parts = item.itemKey.split('::');
    const slotKey = parts.slice(0, 4).join('::');
    const auditKey = item.cleanName
      ? `${slotKey}::p:${item.cleanName.toLowerCase()}`
      : item.itemKey;

    if (raw.trim() === '') {
      setSameCountCheckedMap((prev) => {
        if (!(auditKey in prev) && !(item.itemKey in prev)) return prev;
        const next = { ...prev };
        delete next[auditKey];
        delete next[item.itemKey];
        return next;
      });
      scheduleMixedItemSync(
        item.itemKey,
        { currentQty: '' },
        { skipDebounce: true }
      );
      return;
    }

    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) return;
    const counted = Math.max(0, Math.round(parsed));
    const nextDisp = Math.max(0, item.defaultStartingStock - counted);

    if (counted === item.defaultStartingStock && nextDisp === 0) {
      setSameCountCheckedMap((prev) => ({
        ...prev,
        [auditKey]: String(counted),
      }));
    } else {
      setSameCountCheckedMap((prev) => {
        if (!(auditKey in prev) && !(item.itemKey in prev)) return prev;
        const next = { ...prev };
        delete next[auditKey];
        delete next[item.itemKey];
        return next;
      });
    }

    scheduleMixedItemSync(item.itemKey, {
      currentQty: raw,
      dispenseQty: String(nextDisp),
    });
  };

  const handleAddMixedRow = (machineId: number, slotIndex: number) => {
    const slotKey = getSlotScopeKey(machineId, slotIndex);
    mixedSeqRef.current += 1;
    const newId = `new:${mixedSeqRef.current}`;
    setMixedNewRowsBySlot((prev) => ({
      ...prev,
      [slotKey]: [...(prev[slotKey] ?? []), newId],
    }));
  };

  const handleChangeMixedProductName = (fullItemKey: string, nextName: string) => {
    const matchedPrice = lookupProductUnitPrice(nextName, state);
    scheduleMixedItemSync(
      fullItemKey,
      {
        productName: nextName,
        ...(matchedPrice !== null ? { unitPrice: String(matchedPrice) } : {}),
      },
      { skipDebounce: true }
    );
  };

  const handleRemoveMixedItem = (
    machineId: number,
    slotIndex: number,
    item: MixedSlotResolvedItem
  ) => {
    const fullItemKey = item.itemKey;
    const slotKey = getSlotScopeKey(machineId, slotIndex);
    const stableAuditKey = item.cleanName
      ? `${slotKey}::p:${item.cleanName.toLowerCase()}`
      : fullItemKey;
    if (focusedMixedKeyRef.current === fullItemKey) {
      focusedMixedKeyRef.current = null;
    }
    if (mixedTimersRef.current[fullItemKey] !== undefined) {
      window.clearTimeout(mixedTimersRef.current[fullItemKey]);
      delete mixedTimersRef.current[fullItemKey];
    }
    delete mixedDraftsRef.current[fullItemKey];
    delete mixedRowIdMapRef.current[stableAuditKey];
    setSameCountCheckedMap((prev) => {
      if (!(fullItemKey in prev) && !(stableAuditKey in prev)) return prev;
      const next = { ...prev };
      delete next[fullItemKey];
      delete next[stableAuditKey];
      return next;
    });
    setMixedDrafts((prev) => {
      if (!(fullItemKey in prev)) return prev;
      const next = { ...prev };
      delete next[fullItemKey];
      return next;
    });
    setMixedErrors((prev) => {
      if (!(fullItemKey in prev)) return prev;
      const next = { ...prev };
      delete next[fullItemKey];
      return next;
    });

    if (!item.isPersisted) {
      const rawItemId = fullItemKey.slice(slotKey.length + 2);
      setMixedNewRowsBySlot((prev) => {
        const list = prev[slotKey];
        if (!list) return prev;
        const filtered = list.filter((id) => id !== rawItemId);
        const next = { ...prev };
        if (filtered.length > 0) next[slotKey] = filtered;
        else delete next[slotKey];
        return next;
      });
      return;
    }

    if (item.cleanName) {
      latestContextRef.current.onRemoveMixedProduct(
        dateStr,
        machineId,
        slotIndex,
        item.cleanName
      );
    }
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
    const pendingMixedKeys = Object.keys(mixedDraftsRef.current).filter((k) =>
      k.startsWith(prefix)
    );
    for (const mk of pendingMixedKeys) {
      flushMixedItemSync(mk);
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

  const isSlotFilled = (machineId: number, slot?: MachineSlot): boolean => {
    if (!slot) return false;
    const dateProd = resolveSlotHistoryForDate(
      slot,
      machineId,
      activeBranch.dailyRecords,
      dateStr
    ).productName;
    return dateProd.trim() !== '' || getSlotUnifiedStock(machineId, slot, dateProd) > 0;
  };

  const handleMachineSelectChange = (nextMachineId: number) => {
    flushAllPendingSlotSyncs();
    const m = state.machines.find((item) => item.id === nextMachineId) ?? state.machines[0];
    if (!m) {
      setSelectedMachineId(1);
      setSelectedSlotIndex(1);
      return;
    }
    setSelectedMachineId(m.id);
    setLockerZoneFilter('all');
    const targetSlot =
      m.slots.length > 0 ? m.slots.find((s) => isSlotFilled(m.id, s)) ?? m.slots[0] : undefined;
    setSelectedSlotIndex(targetSlot?.slotIndex ?? 1);
  };

  const selectedActiveIndex = useMemo(
    () => activeMachines.findIndex((m) => m.id === selectedMachine?.id),
    [activeMachines, selectedMachine?.id]
  );

  const canGoPrevMachine = selectedActiveIndex > 0;
  const canGoNextMachine =
    selectedActiveIndex >= 0 && selectedActiveIndex < activeMachines.length - 1;

  const handleShiftMachine = (delta: -1 | 1) => {
    if (activeMachines.length === 0) return;
    if (selectedActiveIndex < 0) {
      handleMachineSelectChange(activeMachines[0].id);
      return;
    }
    const nextIdx = selectedActiveIndex + delta;
    if (nextIdx < 0 || nextIdx >= activeMachines.length) return;
    handleMachineSelectChange(activeMachines[nextIdx].id);
  };

  const shiftMachineRef = useRef(handleShiftMachine);
  const modalOpenRef = useRef(false);
  shiftMachineRef.current = handleShiftMachine;
  modalOpenRef.current = Boolean(
    recallModal || confirmResetOpen || revenueImportPreview
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (modalOpenRef.current) return;
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
      e.preventDefault();
      const activeEl = document.activeElement;
      if (activeEl instanceof HTMLElement) {
        activeEl.blur();
      }
      shiftMachineRef.current(e.key === 'ArrowUp' ? -1 : 1);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        'cranenote:showMonthlyCumulative',
        showMonthlyCumulative ? '1' : '0'
      );
    } catch {
      // ignore storage errors
    }
  }, [showMonthlyCumulative]);

  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth);
    onResize();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem('cranenote:fieldModePref', fieldModePref);
    } catch {
      // ignore storage errors
    }
  }, [fieldModePref]);

  const isMobileViewport = viewportWidth < 768;
  const isTabletViewport = viewportWidth >= 768 && viewportWidth < 1280;
  const isFieldMode = isMobileViewport
    ? true
    : fieldModePref === 'auto'
      ? isTabletViewport
      : fieldModePref === 'field';
  const isMobileFieldUI = isMobileViewport;
  const isTabletFieldSplit = !isMobileViewport && isFieldMode;

  useEffect(() => {
    if (!isMobileFieldUI && mobileSheetOpen) {
      setMobileSheetOpen(false);
    }
  }, [isMobileFieldUI, mobileSheetOpen]);

  useEffect(() => {
    const exists = state.machines.some((m) => m.id === selectedMachineId);
    const targetId = exists ? selectedMachineId : firstActiveMachineId;
    const m = state.machines.find((item) => item.id === targetId);
    if (!m) return;
    setSelectedMachineId(m.id);
    const targetSlot =
      m.slots.length > 0 ? m.slots.find((s) => isSlotFilled(m.id, s)) ?? m.slots[0] : undefined;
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
    const key = getSlotScopeKey(machineId, slotIndex);
    const existingDraft = slotDraftsRef.current[key] ?? {};
    const draftInitNum =
      existingDraft.initialQty !== undefined && existingDraft.initialQty.trim() !== ''
        ? Math.max(0, Math.round(Number(existingDraft.initialQty) || 0))
        : 0;
    const machineObj = state.machines.find((m) => m.id === machineId);
    const slotObj = machineObj?.slots.find((s) => s.slotIndex === slotIndex);
    const currentDateProd = slotObj
      ? resolveSlotHistoryForDate(slotObj, machineId, activeBranch.dailyRecords, dateStr)
          .productName
      : '';
    const savedInit = getSlotDayLogs(machineId, slotIndex, val || currentDateProd).initialQty;
    const isClearingExistingName =
      val.trim() === '' && currentDateProd.trim() !== '';
    const shouldDeferSync =
      isClearingExistingName ||
      (panelTab === 'initial' && savedInit === 0 && draftInitNum === 0);

    scheduleSlotSync(
      machineId,
      slotIndex,
      {
        productName: val,
        ...(matchedPrice !== null ? { unitPrice: String(matchedPrice) } : {}),
      },
      { skipDebounce: shouldDeferSync }
    );
  };

  const triggerUndoClearToast = (
    machineId: number,
    slotIndex: number,
    previousProductName: string,
    previousSlotAlias: string
  ) => {
    if (undoClearTimerRef.current !== null) {
      window.clearTimeout(undoClearTimerRef.current);
    }
    setUndoClearToast({
      machineId,
      slotIndex,
      previousProductName,
      previousSlotAlias,
    });
    undoClearTimerRef.current = window.setTimeout(() => {
      setUndoClearToast(null);
      undoClearTimerRef.current = null;
    }, 6000);
  };

  const handleRequestClearProductName = (
    machineId: number,
    machineLabel: string,
    slot: MachineSlot
  ) => {
    const scopeKey = getSlotScopeKey(machineId, slot.slotIndex);
    const draft = slotDraftsRef.current[scopeKey] ?? slotDrafts[scopeKey] ?? {};
    const dateHistory = resolveSlotHistoryForDate(
      slot,
      machineId,
      activeBranch.dailyRecords,
      dateStr
    );
    const savedName = dateHistory.productName.trim();
    const displayName = (
      draft.productName !== undefined ? draft.productName : dateHistory.productName
    ).trim();
    const displayAlias = (
      draft.slotAlias !== undefined ? draft.slotAlias : dateHistory.slotAlias || ''
    ).trim();
    const slotStock = savedName ? getSlotUnifiedStock(machineId, slot, savedName) : 0;
    const dayLogs = (activeBranch.dailyRecords[dateStr]?.supplyLogs ?? []).filter(
      (l) =>
        l.machineId === machineId &&
        l.slotIndex === slot.slotIndex &&
        l.type !== 'recall' &&
        l.type !== 'return'
    );
    const dayLogsCount = dayLogs.length;

    // Pure unsaved draft (no saved product, no stock, no logs): clear instantly + undo bar
    if (!savedName && slotStock <= 0 && dayLogsCount === 0) {
      if (!displayName && !displayAlias) return;
      clearSlotTimersAndDraft(machineId, slot.slotIndex);
      triggerUndoClearToast(machineId, slot.slotIndex, displayName, displayAlias);
      return;
    }

    const hasEarlierCarryover =
      Boolean(dateHistory.startDate) &&
      dateHistory.startDate < dateStr &&
      slotStock > 0;

    setClearAliasChecked(true);
    setClearRecallQtyInput(String(Math.max(0, slotStock)));
    setClearProductModal({
      machineId,
      machineLabel,
      slotIndex: slot.slotIndex,
      productName: savedName || displayName,
      slotAlias: displayAlias,
      currentSlotQty: Math.max(0, slotStock),
      dayLogsCount,
      hasEarlierCarryover,
    });
  };

  const isQuadMachine = selectedMachine?.type === 'quad';
  const isLockerMachine = selectedMachine?.type === 'locker';
  const isBaselineMachine = isBaselineTargetMachineType(selectedMachine?.type);
  const showSlotDropdown = selectedMachine?.type === 'rotating';

  const resolveSlotValues = (machineId: number, slot: MachineSlot) => {
    const scopeKey = getSlotScopeKey(machineId, slot.slotIndex);
    const draft = slotDrafts[scopeKey] ?? {};
    const dateHistory = resolveSlotHistoryForDate(
      slot,
      machineId,
      activeBranch.dailyRecords,
      dateStr
    );
    const productNameVal =
      draft.productName !== undefined ? draft.productName : dateHistory.productName;
    const cleanName = productNameVal.trim();
    const slotAliasVal =
      draft.slotAlias !== undefined ? draft.slotAlias : dateHistory.slotAlias || '';
    const cleanAlias = slotAliasVal.trim();
    const parKey = getParDraftKey(machineId, slot.slotIndex);
    const slotPar = dateHistory.hasHistoryEntry ? dateHistory.parLevel : 0;
    const effectivePar =
      parDrafts[parKey] !== undefined
        ? Math.max(0, Math.round(Number(parDrafts[parKey]) || 0))
        : slotPar;

    const slotStock = cleanName ? getSlotUnifiedStock(machineId, slot, cleanName) : 0;

    const saved = getSlotDayLogs(machineId, slot.slotIndex, cleanName);
    const autoPrice = cleanName ? lookupProductUnitPrice(cleanName, state) : null;
    const unitPriceStr =
      draft.unitPrice !== undefined
        ? draft.unitPrice
        : autoPrice !== null
          ? String(autoPrice)
          : dateHistory.unitPrice > 0
            ? String(dateHistory.unitPrice)
            : '';
    const unitPriceNum =
      draft.unitPrice !== undefined && draft.unitPrice !== ''
        ? Math.max(0, Math.round(Number(draft.unitPrice) || 0))
        : autoPrice !== null
          ? autoPrice
          : dateHistory.unitPrice || 0;

    const defaultMorningNum = saved.supplyMorning + saved.supplyUnlabeled;
    const replenishMorningStr =
      draft.replenishMorning !== undefined
        ? draft.replenishMorning
        : defaultMorningNum > 0
          ? String(defaultMorningNum)
          : '';
    const replenishAfternoonStr =
      draft.replenishAfternoon !== undefined
        ? draft.replenishAfternoon
        : saved.supplyAfternoon > 0
          ? String(saved.supplyAfternoon)
          : '';
    const replenishExtraStr =
      draft.replenishExtra !== undefined
        ? draft.replenishExtra
        : saved.supplyExtra > 0
          ? String(saved.supplyExtra)
          : '';

    const repMorningNum = Math.max(0, Math.round(Number(replenishMorningStr) || 0));
    const repAfternoonNum = Math.max(0, Math.round(Number(replenishAfternoonStr) || 0));
    const repExtraNum = Math.max(0, Math.round(Number(replenishExtraStr) || 0));
    const hasBreakdownDraft =
      draft.replenishMorning !== undefined ||
      draft.replenishAfternoon !== undefined ||
      draft.replenishExtra !== undefined;

    const replenishStr =
      draft.replenishQty !== undefined
        ? draft.replenishQty
        : hasBreakdownDraft
          ? String(repMorningNum + repAfternoonNum + repExtraNum)
          : String(saved.supplyQty);
    const dispenseStr =
      draft.dispenseQty !== undefined ? draft.dispenseQty : String(saved.dispenseQty);
    const initialStr =
      draft.initialQty !== undefined ? draft.initialQty : String(saved.initialQty);

    const repNum = hasBreakdownDraft
      ? repMorningNum + repAfternoonNum + repExtraNum
      : Math.max(0, Math.round(Number(replenishStr) || 0));
    const dispNum = Math.max(0, Math.round(Number(dispenseStr) || 0));
    const initNum = Math.max(0, Math.round(Number(initialStr) || 0));

    // 고정 기준 수량: 전일 마감 잔여 또는 당일 초기 세팅 수량 (당일 실사·보충·배출 반영 전 기준)
    const defaultStartingStock = Math.max(
      0,
      slotStock - saved.auditNet - saved.supplyQty + saved.dispenseQty
    );
    const defaultCountedStock = Math.max(
      0,
      defaultStartingStock + saved.auditNet - saved.dispenseQty
    );
    const hasSavedMorningAudit = saved.dispenseQty > 0 || saved.auditNet !== 0;

    // 기존 관물대용 currentQtyStr (미입력 시 기본 기대수량 숫자 표시)
    const currentQtyStr =
      draft.currentQty !== undefined ? draft.currentQty : String(defaultCountedStock);
    const currentNum =
      draft.currentQty !== undefined && draft.currentQty.trim() !== ''
        ? Math.max(0, Math.round(Number(draft.currentQty) || 0))
        : defaultCountedStock;

    // 1종·4종·회전판 [아침 실사] 입력칸: 기본값은 빈 칸('')으로 미체크 상태와 실제 재고 0개를 명확히 구분
    const morningAuditStr =
      draft.currentQty !== undefined
        ? draft.currentQty
        : sameCountCheckedMap[scopeKey] !== undefined
          ? sameCountCheckedMap[scopeKey]
          : hasSavedMorningAudit
            ? String(defaultCountedStock)
            : '';
    const isMorningAuditEntered = morningAuditStr.trim() !== '';
    const morningAuditNum = isMorningAuditEntered
      ? Math.max(0, Math.round(Number(morningAuditStr) || 0))
      : null;

    const deltaInit = initNum - saved.initialQty;
    const deltaRep = repNum - saved.supplyQty;
    // 반영 후 기계수량:
    // - 아침 실사 입력 시: [아침 실사 + 총 보충수량(오전+오후+추가)] (= 전일 잔여 - 배출수량 + 총 보충수량)
    // - 아침 실사 미입력(빈 칸) 시: [전일 잔여 + 총 보충수량(오전+오후+추가)] (배출 직접 입력 시 차감)
    const expectedRemaining =
      morningAuditNum !== null && morningAuditNum > defaultStartingStock
        ? morningAuditNum + deltaInit + repNum
        : defaultStartingStock + deltaInit - dispNum + repNum;

    const matchedInv = cleanName
      ? inventoryProducts.find(
          (p) => p.productName.toLowerCase() === cleanName.toLowerCase()
        )
      : undefined;

    const oldSlotName = dateHistory.productName.trim();
    const extraCurrentNeeded =
      morningAuditNum !== null ? Math.max(0, morningAuditNum - defaultStartingStock) : 0;
    const netWarehouseDelta = deltaInit + deltaRep + extraCurrentNeeded;
    const effectiveWarehouseNeed =
      cleanName.toLowerCase() !== oldSlotName.toLowerCase()
        ? initNum + repNum + extraCurrentNeeded
        : netWarehouseDelta;
    const warehouseInsufficient =
      Boolean(cleanName) &&
      matchedInv !== undefined &&
      effectiveWarehouseNeed > 0 &&
      effectiveWarehouseNeed > matchedInv.warehouseQty;
    const projectedWarehouseQty =
      matchedInv !== undefined
        ? matchedInv.warehouseQty - Math.max(0, effectiveWarehouseNeed)
        : 0;

    const stockAfterSupply =
      Math.max(defaultStartingStock, morningAuditNum ?? defaultStartingStock) + deltaInit + repNum;
    const dispenseExceeded = dispNum > stockAfterSupply;

    return {
      scopeKey,
      slot,
      saved,
      dateProductName: dateHistory.productName,
      slotPar,
      effectivePar,
      productNameVal,
      cleanName,
      slotAliasVal,
      cleanAlias,
      autoPrice,
      unitPriceStr,
      unitPriceNum,
      currentQtyStr,
      currentNum,
      morningAuditStr,
      isMorningAuditEntered,
      morningAuditNum,
      defaultStartingStock,
      replenishStr,
      replenishMorningStr,
      replenishAfternoonStr,
      replenishExtraStr,
      repMorningNum,
      repAfternoonNum,
      repExtraNum,
      dispenseStr,
      initialStr,
      repNum,
      dispNum,
      initNum,
      slotStock,
      expectedRemaining,
      matchedInv,
      warehouseInsufficient,
      projectedWarehouseQty,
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
    flushAllPendingSlotSyncs();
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
    parDrafts,
    dayLogsBySlotProduct,
    branchSlotStockMap,
    inventoryProducts,
    state,
    dateStr,
    storeScopeKey,
  ]);

  const resolveMixedItemsForSlot = (
    machineId: number,
    slotIndex: number,
    primaryProductName: string
  ): MixedSlotResolvedItem[] => {
    const slotKey = getSlotScopeKey(machineId, slotIndex);
    const persistedList = getSlotMixedProductsForDate(
      machineId,
      slotIndex,
      activeBranch.dailyRecords,
      dateStr,
      primaryProductName,
      branchSlotStockMap
    );
    const persistedKeys = new Set(
      persistedList.map((p) => normalizeProductName(p.productName).toLowerCase())
    );
    const newRowIds = mixedNewRowsBySlot[slotKey] ?? [];

    const entries: Array<{
      itemKey: string;
      isPersisted: boolean;
      persistedName: string;
      persistedUnitPrice: number;
    }> = [
      ...persistedList.map((p) => ({
        itemKey: `${slotKey}::p:${p.productName}`,
        isPersisted: true,
        persistedName: p.productName,
        persistedUnitPrice: p.unitPrice,
      })),
      ...newRowIds
        .filter((rawId) => {
          const dk = `${slotKey}::${rawId}`;
          const dn = normalizeProductName(mixedDrafts[dk]?.productName || '').toLowerCase();
          if (!dn || !persistedKeys.has(dn)) return true;
          // If the user is actively focused or still has a pending draft on this new row,
          // keep rendering it via the persisted entry instead of dropping its draft.
          if (focusedMixedKeyRef.current === dk) return true;
          return false;
        })
        .map((rawId) => ({
          itemKey: `${slotKey}::${rawId}`,
          isPersisted: false,
          persistedName: '',
          persistedUnitPrice: 0,
        })),
    ];

    // Deduplicate when a focused new row matches a newly persisted product so only one card renders
    const focusedNewNameKeys = new Set<string>();
    for (const e of entries) {
      if (!e.isPersisted) {
        const dn = normalizeProductName(mixedDrafts[e.itemKey]?.productName || '').toLowerCase();
        if (dn && persistedKeys.has(dn)) focusedNewNameKeys.add(dn);
      }
    }
    const visibleEntries = entries.filter((e) => {
      if (e.isPersisted) {
        return !focusedNewNameKeys.has(normalizeProductName(e.persistedName).toLowerCase());
      }
      return true;
    });

    return visibleEntries.map((entry, idx) => {
      const draft = mixedDrafts[entry.itemKey] ?? {};
      const productNameVal =
        draft.productName !== undefined ? draft.productName : entry.persistedName;
      const cleanName = normalizeProductName(productNameVal);
      const nameKey = cleanName.toLowerCase();
      const stableAuditKey = nameKey ? `${slotKey}::p:${nameKey}` : entry.itemKey;
      const mappedRawId = entry.isPersisted && nameKey ? mixedRowIdMapRef.current[stableAuditKey] : undefined;
      const reactKey = mappedRawId ? `${slotKey}::${mappedRawId}` : entry.itemKey;

      const saved = nameKey
        ? mixedDayLogsBySlotProduct.get(`${machineId}::${slotIndex}::${nameKey}`) ?? {
            initialQty: 0,
            supplyQty: 0,
            supplyMorning: 0,
            supplyAfternoon: 0,
            supplyExtra: 0,
            supplyUnlabeled: 0,
            dispenseQty: 0,
            auditNet: 0,
            hasAuditLog: false,
          }
        : {
            initialQty: 0,
            supplyQty: 0,
            supplyMorning: 0,
            supplyAfternoon: 0,
            supplyExtra: 0,
            supplyUnlabeled: 0,
            dispenseQty: 0,
            auditNet: 0,
            hasAuditLog: false,
          };

      const slotStock = cleanName
        ? getSlotStockFromLogs(branchSlotStockMap, machineId, slotIndex, cleanName)
        : 0;
      const autoPrice = cleanName ? lookupProductUnitPrice(cleanName, state) : null;
      const unitPriceStr =
        draft.unitPrice !== undefined
          ? draft.unitPrice
          : autoPrice !== null
            ? String(autoPrice)
            : entry.persistedUnitPrice > 0
              ? String(entry.persistedUnitPrice)
              : '';
      const unitPriceNum =
        draft.unitPrice !== undefined && draft.unitPrice !== ''
          ? Math.max(0, Math.round(Number(draft.unitPrice) || 0))
          : autoPrice !== null
            ? autoPrice
            : entry.persistedUnitPrice || 0;

      const defaultMorningNum = saved.supplyMorning + saved.supplyUnlabeled;
      const replenishMorningStr =
        draft.replenishMorning !== undefined
          ? draft.replenishMorning
          : defaultMorningNum > 0
            ? String(defaultMorningNum)
            : '';
      const replenishAfternoonStr =
        draft.replenishAfternoon !== undefined
          ? draft.replenishAfternoon
          : saved.supplyAfternoon > 0
            ? String(saved.supplyAfternoon)
            : '';
      const replenishExtraStr =
        draft.replenishExtra !== undefined
          ? draft.replenishExtra
          : saved.supplyExtra > 0
            ? String(saved.supplyExtra)
            : '';

      const repMorningNum = Math.max(0, Math.round(Number(replenishMorningStr) || 0));
      const repAfternoonNum = Math.max(0, Math.round(Number(replenishAfternoonStr) || 0));
      const repExtraNum = Math.max(0, Math.round(Number(replenishExtraStr) || 0));
      const hasBreakdownDraft =
        draft.replenishMorning !== undefined ||
        draft.replenishAfternoon !== undefined ||
        draft.replenishExtra !== undefined;

      const repNum = hasBreakdownDraft
        ? repMorningNum + repAfternoonNum + repExtraNum
        : saved.supplyQty;
      const dispenseStr =
        draft.dispenseQty !== undefined
          ? draft.dispenseQty
          : saved.dispenseQty > 0
            ? String(saved.dispenseQty)
            : '';
      const initialStr =
        draft.initialQty !== undefined
          ? draft.initialQty
          : saved.initialQty > 0
            ? String(saved.initialQty)
            : '';
      const dispNum = Math.max(0, Math.round(Number(dispenseStr) || 0));
      const initNum = Math.max(0, Math.round(Number(initialStr) || 0));

      const defaultStartingStock = Math.max(
        0,
        slotStock - saved.auditNet - saved.supplyQty + saved.dispenseQty
      );
      const defaultCountedStock = Math.max(
        0,
        defaultStartingStock + saved.auditNet - saved.dispenseQty
      );
      const hasSavedAudit =
        saved.dispenseQty > 0 || saved.auditNet !== 0 || saved.hasAuditLog;
      const morningAuditStr =
        draft.currentQty !== undefined
          ? draft.currentQty
          : sameCountCheckedMap[stableAuditKey] !== undefined
            ? sameCountCheckedMap[stableAuditKey]
            : sameCountCheckedMap[entry.itemKey] !== undefined
              ? sameCountCheckedMap[entry.itemKey]
              : hasSavedAudit
                ? String(defaultCountedStock)
                : '';
      const isMorningAuditEntered = morningAuditStr.trim() !== '';
      const parsedAudit = isMorningAuditEntered ? Number(morningAuditStr) : NaN;
      const morningAuditNum =
        isMorningAuditEntered && Number.isFinite(parsedAudit)
          ? Math.max(0, Math.round(parsedAudit))
          : null;

      const deltaInit = initNum - saved.initialQty;
      const deltaRep = repNum - saved.supplyQty;
      const expectedRemaining =
        morningAuditNum !== null && morningAuditNum > defaultStartingStock
          ? morningAuditNum + deltaInit + repNum
          : defaultStartingStock + deltaInit - dispNum + repNum;

      const matchedInv = cleanName
        ? inventoryProducts.find((p) => p.productName.toLowerCase() === nameKey)
        : undefined;
      const extraCurrentNeeded =
        morningAuditNum !== null ? Math.max(0, morningAuditNum - defaultStartingStock) : 0;
      const effectiveWarehouseNeed = deltaInit + deltaRep + extraCurrentNeeded;
      const warehouseInsufficient =
        Boolean(cleanName) &&
        matchedInv !== undefined &&
        effectiveWarehouseNeed > 0 &&
        effectiveWarehouseNeed > matchedInv.warehouseQty;
      const projectedWarehouseQty =
        matchedInv !== undefined
          ? matchedInv.warehouseQty - Math.max(0, effectiveWarehouseNeed)
          : 0;
      const stockAfterSupply =
        Math.max(defaultStartingStock, morningAuditNum ?? defaultStartingStock) +
        deltaInit +
        repNum;
      const dispenseExceeded = dispNum > stockAfterSupply;

      return {
        itemKey: entry.itemKey,
        reactKey,
        isPersisted: entry.isPersisted,
        labelIndex: idx + 2,
        productNameVal,
        cleanName,
        autoPrice,
        unitPriceStr,
        unitPriceNum,
        defaultStartingStock,
        morningAuditStr,
        isMorningAuditEntered,
        morningAuditNum,
        replenishMorningStr,
        replenishAfternoonStr,
        replenishExtraStr,
        dispenseStr,
        initialStr,
        repNum,
        dispNum,
        initNum,
        slotStock,
        expectedRemaining,
        matchedInv,
        warehouseInsufficient,
        projectedWarehouseQty,
        dispenseExceeded,
        replenishAmount: repNum * unitPriceNum,
        dispenseAmount: dispNum * unitPriceNum,
        initialAmount: initNum * unitPriceNum,
        savedInitialQty: saved.initialQty,
        hasSavedAudit,
        isPendingSync: Object.keys(draft).length > 0,
        errorMsg: mixedErrors[entry.itemKey],
      };
    });
  };

  const quadTotals = useMemo(() => {
    return quadSlotsComputed.reduce(
      (acc, item) => {
        const mixedList = selectedMachine
          ? resolveMixedItemsForSlot(
              selectedMachine.id,
              item.slot.slotIndex,
              item.productNameVal.trim() || item.dateProductName.trim()
            )
          : [];
        const mixedRepQty = mixedList.reduce((s, m) => s + m.repNum, 0);
        const mixedRepAmt = mixedList.reduce((s, m) => s + m.replenishAmount, 0);
        const mixedDispQty = mixedList.reduce((s, m) => s + m.dispNum, 0);
        const mixedDispAmt = mixedList.reduce((s, m) => s + m.dispenseAmount, 0);
        const mixedInitQty = mixedList.reduce((s, m) => s + m.initNum, 0);
        const mixedInitAmt = mixedList.reduce((s, m) => s + m.initialAmount, 0);
        return {
          repQty: acc.repQty + item.repNum + mixedRepQty,
          repAmt: acc.repAmt + item.replenishAmount + mixedRepAmt,
          dispQty: acc.dispQty + item.dispNum + mixedDispQty,
          dispAmt: acc.dispAmt + item.dispenseAmount + mixedDispAmt,
          initQty: acc.initQty + item.initNum + mixedInitQty,
          initAmt: acc.initAmt + item.initialAmount + mixedInitAmt,
          initCount:
            acc.initCount + (item.initNum > 0 || mixedInitQty > 0 ? 1 : 0),
        };
      },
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    quadSlotsComputed,
    selectedMachine,
    mixedDrafts,
    mixedNewRowsBySlot,
    mixedErrors,
    sameCountCheckedMap,
    mixedDayLogsBySlotProduct,
    branchSlotStockMap,
    activeBranch.dailyRecords,
    inventoryProducts,
    state,
    dateStr,
    storeScopeKey,
  ]);

  const lockerSlotsMeta = useMemo<LockerMinimapSlotItem[]>(() => {
    if (!isLockerMachine || !selectedMachine) return [];
    const byIndex = new Map<number, MachineSlot>();
    for (const s of selectedMachine.slots) {
      byIndex.set(s.slotIndex, s);
    }
    return Array.from({ length: 40 }, (_, i) => {
      const slotIdx = i + 1;
      const slot = byIndex.get(slotIdx);
      if (!slot) {
        return {
          slotIndex: slotIdx,
          productName: '',
          qty: 0,
          isSettledToday: false,
        };
      }
      const computed = resolveSlotValues(selectedMachine.id, slot);
      const hasDraft = Boolean(
        slotDrafts[computed.scopeKey] &&
          (slotDrafts[computed.scopeKey].currentQty !== undefined ||
            slotDrafts[computed.scopeKey].replenishQty !== undefined ||
            slotDrafts[computed.scopeKey].dispenseQty !== undefined ||
            slotDrafts[computed.scopeKey].initialQty !== undefined)
      );
      const displayQty = Math.max(0, hasDraft ? computed.expectedRemaining : computed.slotStock);
      const isSettledToday =
        computed.saved.initialQty > 0 ||
        computed.saved.supplyQty > 0 ||
        computed.saved.dispenseQty > 0 ||
        computed.saved.auditNet !== 0 ||
        computed.initNum > 0 ||
        computed.repNum > 0 ||
        computed.dispNum > 0;
      return {
        slotIndex: slotIdx,
        productName: computed.cleanName,
        slotAlias: computed.cleanAlias,
        qty: displayQty,
        isSettledToday,
      };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    isLockerMachine,
    selectedMachine,
    slotDrafts,
    parDrafts,
    dayLogsBySlotProduct,
    branchSlotStockMap,
    inventoryProducts,
    state,
    dateStr,
    storeScopeKey,
  ]);

  const handleQuickStep = (
    machineId: number,
    slotIndex: number,
    field: 'replenishQty' | 'dispenseQty',
    currentVal: number,
    delta: number,
    baseStartingStock?: number
  ) => {
    const nextVal = Math.max(0, currentVal + delta);
    if (field === 'dispenseQty' && baseStartingStock !== undefined) {
      const nextCounted = Math.max(0, baseStartingStock - nextVal);
      scheduleSlotSync(machineId, slotIndex, {
        dispenseQty: String(nextVal),
        currentQty: String(nextCounted),
      });
      return;
    }
    scheduleSlotSync(machineId, slotIndex, {
      [field]: String(nextVal),
    });
  };

  const openRecallModal = (
    machineId: number,
    machineLabel: string,
    slot: MachineSlot
  ) => {
    const dateHistory = resolveSlotHistoryForDate(
      slot,
      machineId,
      activeBranch.dailyRecords,
      dateStr
    );
    const existingName = dateHistory.productName.trim();
    const existingQty = getSlotUnifiedStock(machineId, slot, existingName);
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

  // Full-day cost/profit totals (preserves pre-replacement product replenishment cost)
  const supplyByMachine = useMemo(
    () => computeDaySupplyByMachine(supplyLogs),
    [supplyLogs]
  );

  // Active-cycle totals per machine (only counts logs after each slot's latest [초기 세팅] reset point)
  const activeCycleByMachine = useMemo(
    () => computeDayActiveCycleByMachine(supplyLogs),
    [supplyLogs]
  );

  const fullDispensedByMachine = useMemo(() => {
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
    ? (activeCycleByMachine.get(selectedMachine.id)?.dispenseQty ?? 0)
    : 0;
  const selectedMachineSupply = selectedMachine
    ? (activeCycleByMachine.get(selectedMachine.id)?.replenishQty ?? 0)
    : 0;
  const selectedMachineInitial = selectedMachine
    ? (activeCycleByMachine.get(selectedMachine.id)?.initialQty ?? 0)
    : 0;

  const prevDateStr = useMemo(() => getPreviousDateStr(dateStr), [dateStr]);
  const selectedMachinePrevStats = useMemo(() => {
    if (!selectedMachine) {
      return { revenue: 0, hasRevenue: false, dispenseQty: 0, hasDispense: false };
    }
    const prevRecord = activeBranch.dailyRecords[prevDateStr];
    const rawRev = prevRecord?.machineRevenues?.[selectedMachine.id];
    const hasRevKey =
      prevRecord?.machineRevenues != null &&
      Object.prototype.hasOwnProperty.call(prevRecord.machineRevenues, selectedMachine.id);
    const revNum = Number(rawRev) || 0;
    const hasRevenue = hasRevKey && Number.isFinite(Number(rawRev)) && revNum > 0;

    let dispenseQty = 0;
    let hasDispenseLog = false;
    for (const log of prevRecord?.supplyLogs ?? []) {
      if (log.machineId !== selectedMachine.id || log.type !== 'dispense') continue;
      hasDispenseLog = true;
      dispenseQty += Math.max(0, Math.round(Number(log.quantity) || 0));
    }

    return {
      revenue: hasRevenue ? Math.round(revNum) : 0,
      hasRevenue,
      dispenseQty,
      hasDispense: hasDispenseLog && dispenseQty > 0,
    };
  }, [activeBranch.dailyRecords, prevDateStr, selectedMachine]);

  const currentYearMonth = dateStr.slice(0, 7);
  const currentMonthLabel = `${Number(dateStr.slice(5, 7)) || 0}월`;

  const monthMachineStats = useMemo(
    () => computeMonthMachineStats(currentYearMonth, activeBranch.dailyRecords),
    [currentYearMonth, activeBranch.dailyRecords]
  );

  const monthActiveTotals = useMemo(() => {
    let revenue = 0;
    let inputCost = 0;
    let replenishAmount = 0;
    let initialAmount = 0;
    for (const m of activeMachines) {
      const s = monthMachineStats.get(m.id);
      if (!s) continue;
      revenue += s.revenue;
      inputCost += s.inputCost;
      replenishAmount += s.replenishAmount;
      initialAmount += s.initialAmount;
    }
    const profit = revenue - inputCost;
    return { revenue, inputCost, replenishAmount, initialAmount, profit };
  }, [activeMachines, monthMachineStats]);

  const selectedMachineMonthStats = useMemo(() => {
    if (!selectedMachine) {
      return {
        revenue: 0,
        replenishAmount: 0,
        initialAmount: 0,
        inputCost: 0,
        profit: 0,
        marginPct: 0,
      };
    }
    return (
      monthMachineStats.get(selectedMachine.id) ?? {
        revenue: 0,
        replenishAmount: 0,
        initialAmount: 0,
        inputCost: 0,
        profit: 0,
        marginPct: 0,
      }
    );
  }, [monthMachineStats, selectedMachine]);

  const machineBadgesById = useMemo(() => {
    const map = new Map<number, { isSettled: boolean; needsReplenish: boolean }>();
    const sameCountPrefix = `${storeScopeKey}::${dateStr}::`;
    const settledFromLogs = new Set<number>();
    for (const l of supplyLogs) {
      if (
        isAuditAdjustmentLog(l) ||
        l.type === 'dispense' ||
        !l.type ||
        l.type === 'supply'
      ) {
        settledFromLogs.add(l.machineId);
      }
    }
    for (const key of Object.keys(sameCountCheckedMap)) {
      if (!key.startsWith(sameCountPrefix)) continue;
      const mId = Number(key.slice(sameCountPrefix.length).split('::')[0]);
      if (Number.isFinite(mId)) settledFromLogs.add(mId);
    }

    for (const m of state.machines) {
      let needsReplenish = false;
      for (const slot of m.slots) {
        const hist = resolveSlotHistoryForDate(
          slot,
          m.id,
          activeBranch.dailyRecords,
          dateStr
        );
        const cleanProd = hist.productName.trim();
        const slotPar = hist.hasHistoryEntry ? hist.parLevel : 0;
        if (!cleanProd || slotPar <= 0) continue;
        const remaining = getSlotStockFromLogs(
          branchSlotStockMap,
          m.id,
          slot.slotIndex,
          cleanProd
        );
        if (remaining < slotPar * 0.5) {
          needsReplenish = true;
          break;
        }
      }
      map.set(m.id, {
        isSettled: settledFromLogs.has(m.id),
        needsReplenish,
      });
    }
    return map;
  }, [
    storeScopeKey,
    dateStr,
    supplyLogs,
    sameCountCheckedMap,
    state.machines,
    activeBranch.dailyRecords,
    branchSlotStockMap,
  ]);

  const machineStockOverviewById = useMemo(() => {
    const map = new Map<
      number,
      { totalStock: number; totalPar: number; filledSlots: number; totalSlots: number }
    >();
    for (const m of state.machines) {
      let totalStock = 0;
      let totalPar = 0;
      let filledSlots = 0;
      for (const slot of m.slots) {
        const hist = resolveSlotHistoryForDate(
          slot,
          m.id,
          activeBranch.dailyRecords,
          dateStr
        );
        const cleanProd = hist.productName.trim();
        const slotPar = hist.hasHistoryEntry ? hist.parLevel : 0;
        const remaining = cleanProd
          ? getSlotStockFromLogs(branchSlotStockMap, m.id, slot.slotIndex, cleanProd)
          : 0;
        if (cleanProd || remaining > 0) {
          filledSlots += 1;
          totalStock += remaining;
          totalPar += slotPar;
        }
      }
      map.set(m.id, {
        totalStock,
        totalPar,
        filledSlots,
        totalSlots: m.slots.length,
      });
    }
    return map;
  }, [state.machines, activeBranch.dailyRecords, dateStr, branchSlotStockMap]);

  const settledMachineCount = useMemo(() => {
    let count = 0;
    for (const m of activeMachines) {
      if (machineBadgesById.get(m.id)?.isSettled) count += 1;
    }
    return count;
  }, [activeMachines, machineBadgesById]);

  const needsReplenishMachineCount = useMemo(() => {
    let count = 0;
    for (const m of activeMachines) {
      if (machineBadgesById.get(m.id)?.needsReplenish) count += 1;
    }
    return count;
  }, [activeMachines, machineBadgesById]);

  const marginPct =
    summary.revenue > 0 ? ((summary.profit / summary.revenue) * 100).toFixed(1) : '0.0';

  return (
    <div className="space-y-6">
      {/* Header Navigation */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => {
              flushAllPendingSlotSyncs();
              onBackToDiary();
            }}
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

        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          {/* Mode Toggle: PC Full Mode <-> Field Mode (visible on tablet & desktop) */}
          {!isMobileFieldUI && (
            <div
              className="inline-flex items-center border border-slate-200 bg-slate-100 rounded-lg p-0.5"
              role="group"
              aria-label="화면 모드 전환"
            >
              <button
                type="button"
                aria-pressed={!isFieldMode}
                onClick={() => setFieldModePref('pc')}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  !isFieldMode
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                <Monitor className="w-3.5 h-3.5" />
                <span>PC 전체</span>
              </button>
              <button
                type="button"
                aria-pressed={isFieldMode}
                onClick={() => setFieldModePref('field')}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  isFieldMode
                    ? 'bg-blue-600 text-white shadow-xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                <Smartphone className="w-3.5 h-3.5" />
                <span>현장 모드</span>
              </button>
            </div>
          )}

          <div className="inline-flex items-center border border-slate-200 bg-white rounded-lg p-0.5">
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
      </div>

      {/* Auto-Healed Carryover Banner */}
      {autoHealedSlots.length > 0 && carryoverBannerDismissedKey !== carryoverBannerKey && (
        <div
          role="status"
          className="flex items-center justify-between gap-2 px-3.5 py-2 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-900"
        >
          <div className="flex items-center gap-2 min-w-0 overflow-x-auto">
            <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
            <span className="font-semibold whitespace-nowrap">
              이월 자동 보정됨: {autoHealedSlots.length}건
            </span>
            <span className="text-amber-700 whitespace-nowrap">(</span>
            <div className="flex items-center gap-1 flex-nowrap">
              {autoHealedSlots.map((slotInfo, idx) => (
                <React.Fragment key={`${slotInfo.machineId}-${slotInfo.slotIndex}`}>
                  <button
                    type="button"
                    onClick={() => {
                      flushAllPendingSlotSyncs();
                      setSelectedMachineId(slotInfo.machineId);
                      setSelectedSlotIndex(slotInfo.slotIndex);
                      setLockerZoneFilter('all');
                      if (isMobileFieldUI) setMobileSheetOpen(true);
                    }}
                    title={`${slotInfo.machineName} · ${slotInfo.productName} (전일 잔여 ${slotInfo.qty}개 상속)`}
                    className="font-medium underline decoration-amber-400 underline-offset-2 hover:text-amber-950 whitespace-nowrap cursor-pointer"
                  >
                    {slotInfo.label}
                  </button>
                  {idx < autoHealedSlots.length - 1 && (
                    <span className="text-amber-700">,</span>
                  )}
                </React.Fragment>
              ))}
            </div>
            <span className="text-amber-700 whitespace-nowrap">)</span>
          </div>
          <button
            type="button"
            onClick={() => setCarryoverBannerDismissedKey(carryoverBannerKey)}
            aria-label="이월 자동 보정 안내 닫기"
            className="p-1 text-amber-600 hover:text-amber-900 hover:bg-amber-100 rounded-md shrink-0 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Daily KPI Summary: Compact Operational Strip in Field Mode, Full 4-Column Financial KPIs in PC Mode */}
      {isFieldMode ? (
        <div className="grid grid-cols-3 gap-2.5 sm:gap-3">
          <div className="bg-white border border-slate-200 rounded-xl px-3.5 py-3">
            <p className="text-[11px] font-medium text-slate-500">당일 보충 · 배출</p>
            <p className="mt-1 text-sm sm:text-base font-bold font-mono-num whitespace-nowrap">
              <span className="text-amber-700">+{formatNumber(summary.supplyCount)}</span>
              <span className="mx-1 text-slate-300">/</span>
              <span className="text-rose-700">-{formatNumber(summary.dispenseCount)}</span>
            </p>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl px-3.5 py-3">
            <p className="text-[11px] font-medium text-slate-500">정산 진행</p>
            <p className="mt-1 text-sm sm:text-base font-bold font-mono-num text-emerald-700 whitespace-nowrap">
              {settledMachineCount} / {activeMachines.length}대
            </p>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl px-3.5 py-3">
            <p className="text-[11px] font-medium text-slate-500">보충 필요</p>
            <p
              className={`mt-1 text-sm sm:text-base font-bold font-mono-num whitespace-nowrap ${
                needsReplenishMachineCount > 0 ? 'text-amber-600' : 'text-slate-400'
              }`}
            >
              {needsReplenishMachineCount}대
            </p>
          </div>
        </div>
      ) : (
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
      )}

      {/* Main Layout: Mobile 1-Col Cards | Tablet Field 35:65 | PC Full 2-Col (7:5) */}
      <div
        className={
          isMobileFieldUI
            ? 'grid grid-cols-1 gap-4 items-start'
            : isTabletFieldSplit
              ? 'grid grid-cols-[minmax(0,35%)_minmax(0,65%)] gap-4 items-start'
              : 'grid grid-cols-1 xl:grid-cols-12 gap-6 items-start'
        }
      >
        {/* Left: Machine List (Compact Cards on Mobile / Compact Table in Tablet Field Mode / Full Revenue Table on PC) */}
        <section
          className={`${
            isMobileFieldUI
              ? 'bg-transparent'
              : isTabletFieldSplit
                ? 'bg-white border border-slate-200 rounded-xl overflow-hidden min-w-0'
                : 'xl:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden'
          }`}
        >
          {/* Shared Excel file input for both PC toolbar and mobile toolbar */}
          <input
            ref={revenueExcelInputRef}
            type="file"
            accept=".xlsx,.xls,.csv"
            className="hidden"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (!file) return;
              setRevenueImportError(null);
              setRevenueImportLoading(true);
              try {
                const parsed = await parseTerminalRevenueExcel(file, {
                  targetDateStr: dateStr,
                  currentStoreName: activeBranch.name || state.storeName,
                  machines: state.machines,
                  existingRevenues: machineRevenues,
                });
                setRevenueImportPreview(parsed);
              } catch (err) {
                setRevenueImportError(
                  err instanceof Error
                    ? err.message
                    : '매출 엑셀 파일을 읽는 중 오류가 발생했습니다.'
                );
              } finally {
                setRevenueImportLoading(false);
              }
            }}
          />

          {isMobileFieldUI ? (
            <div className="space-y-2.5">
              {/* Compact 1~2 line mobile toolbar */}
              <div className="bg-white border border-slate-200 rounded-xl px-3 py-2.5 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-3">
                  <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer select-none whitespace-nowrap">
                    <input
                      type="checkbox"
                      checked={showInactive}
                      onChange={(e) => setShowInactive(e.target.checked)}
                      className="rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                    />
                    <span>미사용 포함</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer select-none whitespace-nowrap">
                    <input
                      type="checkbox"
                      checked={showMonthlyCumulative}
                      onChange={(e) => setShowMonthlyCumulative(e.target.checked)}
                      className="rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                    />
                    <span>월 누적</span>
                  </label>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={revenueImportLoading}
                    onClick={() => {
                      setRevenueImportError(null);
                      revenueExcelInputRef.current?.click();
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 rounded-lg transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                    <span>{revenueImportLoading ? '읽는 중...' : '엑셀'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmResetOpen(true)}
                    aria-label="당일 투입 원가 매출액 초기화"
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 hover:bg-rose-100 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>리셋</span>
                  </button>
                </div>
              </div>

              {revenueImportError && (
                <div className="px-3 py-2 rounded-xl bg-rose-50 border border-rose-200 flex items-center justify-between gap-2 text-xs text-rose-700">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-rose-600" />
                    <span className="truncate">{revenueImportError}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setRevenueImportError(null)}
                    aria-label="오류 안내 닫기"
                    className="p-0.5 text-rose-500 hover:text-rose-700 cursor-pointer shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {/* Mobile 2-line compact revenue cards (no horizontal scroll) */}
              <div className="space-y-2">
                {activeMachines.map((machine) => {
                  const rev = machineRevenues[machine.id] ?? 0;
                  const fullSup = supplyByMachine.get(machine.id) ?? {
                    replenishQty: 0,
                    replenishAmount: 0,
                    initialQty: 0,
                    initialAmount: 0,
                  };
                  const sup = activeCycleByMachine.get(machine.id) ?? {
                    replenishQty: 0,
                    replenishAmount: 0,
                    initialQty: 0,
                    initialAmount: 0,
                    dispenseQty: 0,
                  };
                  const machineDispensedQty = sup.dispenseQty;
                  const fullMachineDispensedQty = fullDispensedByMachine.get(machine.id) ?? 0;
                  const profit = rev - fullSup.replenishAmount;
                  const marginPct = rev > 0 ? (profit / rev) * 100 : null;
                  const marginToneClass =
                    marginPct === null
                      ? 'text-slate-400'
                      : marginPct >= 70
                        ? 'text-emerald-700'
                        : marginPct >= 50
                          ? 'text-slate-700'
                          : marginPct >= 0
                            ? 'text-amber-700'
                            : 'text-rose-700';
                  const hasActivity =
                    rev !== 0 ||
                    fullSup.replenishAmount !== 0 ||
                    fullSup.replenishQty !== 0 ||
                    fullMachineDispensedQty !== 0 ||
                    sup.initialQty !== 0;
                  const badges = machineBadgesById.get(machine.id) ?? {
                    isSettled: false,
                    needsReplenish: false,
                  };
                  const isSelected = selectedMachine?.id === machine.id;
                  const mMonth = monthMachineStats.get(machine.id) ?? {
                    revenue: 0,
                    replenishAmount: 0,
                    initialAmount: 0,
                    inputCost: 0,
                    profit: 0,
                    marginPct: 0,
                  };

                  return (
                    <div
                      key={machine.id}
                      onClick={() => {
                        handleMachineSelectChange(machine.id);
                        setMobileSheetOpen(true);
                      }}
                      className={`rounded-xl border px-3 py-2.5 space-y-2 transition-colors cursor-pointer ${
                        !machine.active
                          ? 'bg-slate-200/80 border-slate-300 opacity-60'
                          : isSelected
                            ? 'bg-blue-50/70 border-blue-400'
                            : 'bg-white border-slate-200 hover:border-slate-300'
                      }`}
                    >
                      {/* Row 1: 기계 번호 + 완료 체크(✓) + 유형 드롭다운 / 보충 +N · 배출 N (0 생략) */}
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span
                            className={`px-2 py-0.5 rounded-md text-xs font-bold whitespace-nowrap shrink-0 ${
                              isSelected && machine.active
                                ? 'bg-blue-600 text-white'
                                : 'bg-slate-100 text-slate-900'
                            }`}
                          >
                            {formatMachineLabel(machine)}
                          </span>
                          {badges.isSettled && (
                            <span
                              aria-label="정산 완료"
                              className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-emerald-100 text-emerald-700 shrink-0"
                            >
                              <Check className="w-2.5 h-2.5 stroke-[3]" />
                            </span>
                          )}
                          {badges.needsReplenish && (
                            <span
                              aria-label="보충 필요"
                              className="w-2 h-2 rounded-full bg-amber-500 ring-2 ring-amber-100 shrink-0"
                            />
                          )}
                          <select
                            value={machine.type}
                            aria-label={`${formatMachineLabel(machine)} 유형 선택`}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) => {
                              const nextType = e.target.value as MachineType;
                              onChangeMachineType(machine.id, nextType);
                              setSelectedMachineId(machine.id);
                            }}
                            className="px-1.5 py-0.5 text-[11px] font-medium text-slate-700 bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 cursor-pointer"
                          >
                            {DAILY_MACHINE_TYPE_OPTIONS.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div className="flex items-center gap-2 text-[11px] font-mono-num shrink-0">
                          {sup.replenishQty !== 0 && (
                            <span
                              className={
                                sup.replenishQty > 0
                                  ? 'text-amber-700 font-semibold'
                                  : 'text-emerald-700 font-semibold'
                              }
                            >
                              보충 {sup.replenishQty > 0 ? `+${formatNumber(sup.replenishQty)}` : formatNumber(sup.replenishQty)}
                            </span>
                          )}
                          {machineDispensedQty > 0 && (
                            <span className="text-rose-700 font-semibold">
                              배출 {formatNumber(machineDispensedQty)}
                            </span>
                          )}
                          <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                        </div>
                      </div>

                      {/* Row 2: 매출액 입력칸 / 수익률(%) + 일 수익금 */}
                      <div className="flex items-center justify-between gap-2.5">
                        <div
                          className="flex items-center gap-1.5 shrink-0"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <input
                            type="number"
                            inputMode="numeric"
                            min={0}
                            step={1000}
                            value={rev === 0 ? '' : rev}
                            placeholder="매출액"
                            aria-label={`${formatMachineLabel(machine)} 매출액`}
                            onChange={(e) => {
                              const val = Math.max(0, Math.round(Number(e.target.value) || 0));
                              onUpdateMachineRevenue(dateStr, machine.id, val);
                            }}
                            className="w-28 px-2.5 py-2 text-right font-mono-num text-sm font-semibold bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-transparent"
                          />
                          <span className="text-[11px] text-slate-500">원</span>
                        </div>

                        <div className="flex items-baseline justify-end gap-2.5 font-mono-num min-w-0">
                          <span className={`text-xs font-semibold whitespace-nowrap ${marginToneClass}`}>
                            {marginPct !== null ? `${marginPct.toFixed(1)}%` : '-'}
                          </span>
                          <span
                            className={`text-sm font-bold whitespace-nowrap ${
                              !hasActivity
                                ? 'text-slate-300'
                                : profit >= 0
                                  ? 'text-emerald-700'
                                  : 'text-rose-700'
                            }`}
                          >
                            {!hasActivity ? '-' : formatKRW(profit)}
                          </span>
                        </div>
                      </div>

                      {showMonthlyCumulative && (
                        <div className="pt-1 border-t border-slate-200/70 flex items-center justify-between text-[10px] font-mono-num text-slate-500">
                          <span>월 매출 {formatKRW(mMonth.revenue)}</span>
                          <span>월 수익 {formatKRW(mMonth.profit)}</span>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <>
          <div className={`${isTabletFieldSplit ? 'px-3.5 py-3' : 'px-5 py-3.5'} border-b border-slate-200 flex flex-wrap items-center justify-between gap-2.5`}>
            <div>
              <h2 className={`${isTabletFieldSplit ? 'text-sm' : 'text-base'} font-semibold text-slate-900`}>
                {isTabletFieldSplit ? `기계 목록 (${activeMachines.length}대)` : '기계별 매출 직접 입력'}
              </h2>
              {!isTabletFieldSplit && (
                <p className="hidden lg:block text-xs text-slate-500 mt-0.5">
                  기계 번호 클릭 시 우측 대상 전환 · 입력값 자동 저장
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 sm:gap-3">
              <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer select-none whitespace-nowrap">
                <input
                  type="checkbox"
                  checked={showInactive}
                  onChange={(e) => setShowInactive(e.target.checked)}
                  className="rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                />
                <span>미사용 포함</span>
              </label>

              {!isTabletFieldSplit && (
              <>
              <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer select-none whitespace-nowrap">
                <input
                  type="checkbox"
                  checked={showMonthlyCumulative}
                  onChange={(e) => setShowMonthlyCumulative(e.target.checked)}
                  className="rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                />
                <span>월 누적</span>
              </label>

              <button
                type="button"
                disabled={revenueImportLoading}
                onClick={() => {
                  setRevenueImportError(null);
                  revenueExcelInputRef.current?.click();
                }}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 rounded-lg transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>{revenueImportLoading ? '불러오는 중...' : '엑셀'}</span>
              </button>

              <button
                type="button"
                onClick={() => setConfirmResetOpen(true)}
                aria-label="당일 투입 원가 매출액 초기화"
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 hover:bg-rose-100 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>리셋</span>
              </button>
              </>
              )}
            </div>
          </div>

          {!isTabletFieldSplit && revenueImportError && (
            <div className="px-5 py-2.5 bg-rose-50 border-b border-rose-200 flex items-center justify-between gap-2 text-xs text-rose-700">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600" />
                <span>{revenueImportError}</span>
              </div>
              <button
                type="button"
                onClick={() => setRevenueImportError(null)}
                aria-label="오류 안내 닫기"
                className="p-0.5 text-rose-500 hover:text-rose-700 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                <tr>
                  <th className={`py-2.5 ${isTabletFieldSplit ? 'px-3' : 'px-3.5'} text-left font-medium whitespace-nowrap`}>기계</th>
                  <th className="py-2.5 px-2 text-left font-medium whitespace-nowrap">유형</th>
                  <th className="py-2.5 px-2 text-right font-medium whitespace-nowrap">
                    {isTabletFieldSplit ? '보충/배출' : '보충'}
                  </th>
                  {!isTabletFieldSplit && (
                    <>
                      <th className="py-2.5 px-2 text-right font-medium whitespace-nowrap">배출</th>
                      <th className="py-2.5 px-2.5 text-right font-medium whitespace-nowrap">매출액</th>
                      <th className="py-2.5 px-2 text-right font-medium whitespace-nowrap">수익률</th>
                      <th className="py-2.5 px-3.5 text-right font-medium whitespace-nowrap">일 수익금</th>
                    </>
                  )}
                  {isTabletFieldSplit && (
                    <th className="py-2.5 px-3 text-right font-medium whitespace-nowrap">상태</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {activeMachines.map((machine) => {
                  const rev = machineRevenues[machine.id] ?? 0;
                  const fullSup = supplyByMachine.get(machine.id) ?? {
                    replenishQty: 0,
                    replenishAmount: 0,
                    initialQty: 0,
                    initialAmount: 0,
                  };
                  const sup = activeCycleByMachine.get(machine.id) ?? {
                    replenishQty: 0,
                    replenishAmount: 0,
                    initialQty: 0,
                    initialAmount: 0,
                    dispenseQty: 0,
                  };
                  const machineDispensedQty = sup.dispenseQty;
                  const fullMachineDispensedQty = fullDispensedByMachine.get(machine.id) ?? 0;
                  const profit = rev - fullSup.replenishAmount;
                  const marginPct = rev > 0 ? (profit / rev) * 100 : null;
                  const marginToneClass =
                    marginPct === null
                      ? 'text-slate-400'
                      : marginPct >= 70
                        ? 'text-emerald-700'
                        : marginPct >= 50
                          ? 'text-slate-700'
                          : marginPct >= 0
                            ? 'text-amber-700'
                            : 'text-rose-700';
                  const isSelected = selectedMachine?.id === machine.id;
                  const hasActivity =
                    rev !== 0 ||
                    fullSup.replenishAmount !== 0 ||
                    fullSup.replenishQty !== 0 ||
                    fullMachineDispensedQty !== 0 ||
                    sup.initialQty !== 0;

                  const badges = machineBadgesById.get(machine.id) ?? {
                    isSettled: false,
                    needsReplenish: false,
                  };
                  const mMonth = monthMachineStats.get(machine.id) ?? {
                    revenue: 0,
                    replenishAmount: 0,
                    initialAmount: 0,
                    inputCost: 0,
                    profit: 0,
                    marginPct: 0,
                  };

                  return (
                    <tr
                      key={machine.id}
                      onClick={() => handleMachineSelectChange(machine.id)}
                      className={`cursor-pointer transition-colors ${
                        !machine.active
                          ? 'bg-slate-200/80 hover:bg-slate-200 opacity-60'
                          : isSelected
                            ? 'bg-blue-50/70 hover:bg-blue-50'
                            : 'bg-white hover:bg-slate-50/70'
                      }`}
                    >
                      <td className={`py-2.5 ${isTabletFieldSplit ? 'px-3' : 'px-3.5'} whitespace-nowrap`}>
                        <div className="inline-flex items-center gap-1.5 -ml-1.5">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleMachineSelectChange(machine.id);
                            }}
                            aria-pressed={isSelected}
                            className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md font-medium text-left transition-colors cursor-pointer ${
                              isSelected
                                ? 'bg-blue-600 text-white'
                                : 'text-slate-900 hover:bg-slate-200/70'
                            }`}
                          >
                            <span>{formatMachineLabel(machine)}</span>
                          </button>
                          {badges.isSettled && (
                            <span
                              title="당일 정산 완료 (실사 또는 보충 기록 있음)"
                              aria-label="정산 완료"
                              className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-emerald-100 text-emerald-700 shrink-0"
                            >
                              <Check className="w-2.5 h-2.5 stroke-[3]" />
                            </span>
                          )}
                          {badges.needsReplenish && (
                            <span
                              title="보충 필요 (세팅갯수 대비 50% 미만 칸 있음)"
                              aria-label="보충 필요"
                              className="w-2 h-2 rounded-full bg-amber-500 ring-2 ring-amber-100 shrink-0"
                            />
                          )}
                        </div>
                      </td>
                      <td className="py-2 px-2 text-xs text-slate-600 whitespace-nowrap">
                        <div
                          className="inline-flex items-center"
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
                        </div>
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono-num text-xs whitespace-nowrap">
                        {isTabletFieldSplit ? (
                          <div className="space-y-0.5">
                            <span className={sup.replenishQty > 0 ? 'text-amber-700 font-semibold' : 'text-slate-400'}>
                              보충 {sup.replenishQty > 0 ? `+${formatNumber(sup.replenishQty)}` : '0'}
                            </span>
                            <span className={`block ${machineDispensedQty > 0 ? 'text-rose-700 font-semibold' : 'text-slate-400'}`}>
                              배출 {machineDispensedQty > 0 ? `-${formatNumber(machineDispensedQty)}` : '0'}
                            </span>
                          </div>
                        ) : (
                          <>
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
                                ? `${sup.replenishQty > 0 ? '+' : ''}${formatNumber(sup.replenishQty)}`
                                : '-'}
                            </span>
                            {sup.initialQty > 0 && (
                              <span className="block text-[10px] text-blue-600">
                                초기 {formatNumber(sup.initialQty)}
                              </span>
                            )}
                          </>
                        )}
                      </td>
                      {isTabletFieldSplit ? (
                        <td className="py-2.5 px-3 text-right whitespace-nowrap">
                          {badges.needsReplenish ? (
                            <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-200">
                              보충필요
                            </span>
                          ) : badges.isSettled ? (
                            <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                              완료
                            </span>
                          ) : (
                            <span className="text-[11px] text-slate-400">-</span>
                          )}
                        </td>
                      ) : (
                      <>
                      <td className="py-2.5 px-2 text-right font-mono-num text-xs whitespace-nowrap">
                        <span
                          className={
                            machineDispensedQty > 0
                              ? 'text-rose-700 font-semibold'
                              : 'text-slate-400'
                          }
                        >
                          {machineDispensedQty > 0 ? formatNumber(machineDispensedQty) : '-'}
                        </span>
                      </td>
                      <td className="py-2 px-2.5 text-right align-top">
                        <input
                          type="number"
                          inputMode="numeric"
                          min={0}
                          step={1000}
                          value={rev === 0 ? '' : rev}
                          placeholder="0"
                          aria-label={`${formatMachineLabel(machine)} 매출액`}
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) => {
                            const val = Math.max(0, Math.round(Number(e.target.value) || 0));
                            onUpdateMachineRevenue(dateStr, machine.id, val);
                          }}
                          className="w-24 sm:w-28 px-2 py-1.5 text-right font-mono-num text-sm bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-transparent"
                        />
                        {showMonthlyCumulative && (
                          <span
                            title={`${currentMonthLabel} 누적 매출`}
                            className="block text-[10px] font-mono-num text-slate-400 mt-0.5 whitespace-nowrap"
                          >
                            월 {formatKRW(mMonth.revenue)}
                          </span>
                        )}
                      </td>
                      <td
                        className={`py-2.5 px-2 text-right font-mono-num text-xs font-semibold whitespace-nowrap align-top ${marginToneClass}`}
                      >
                        <span className="block leading-[30px]">
                          {marginPct !== null ? `${marginPct.toFixed(1)}%` : '-'}
                        </span>
                      </td>
                      <td
                        className={`py-2.5 px-3.5 text-right font-mono-num text-xs font-semibold whitespace-nowrap align-top ${
                          !hasActivity
                            ? 'text-slate-300'
                            : profit >= 0
                              ? 'text-emerald-700'
                              : 'text-rose-700'
                        }`}
                      >
                        <span className="block leading-[30px]">
                          {!hasActivity ? '-' : formatKRW(profit)}
                        </span>
                        {showMonthlyCumulative && (
                          <span
                            title={`${currentMonthLabel} 누적 수익금 (매출 ${formatKRW(mMonth.revenue)} - 투입금 ${formatKRW(mMonth.inputCost)})`}
                            className="block text-[10px] font-mono-num font-normal text-slate-400 mt-0.5"
                          >
                            월 {formatKRW(mMonth.profit)}
                          </span>
                        )}
                      </td>
                      </>
                      )}
                    </tr>
                  );
                })}
              </tbody>
              {!isTabletFieldSplit && (() => {
                const totalMarginPct =
                  summary.revenue > 0 ? (summary.profit / summary.revenue) * 100 : null;
                const totalMarginTone =
                  totalMarginPct === null
                    ? 'text-slate-400'
                    : totalMarginPct >= 70
                      ? 'text-emerald-700'
                      : totalMarginPct >= 50
                        ? 'text-slate-700'
                        : totalMarginPct >= 0
                          ? 'text-amber-700'
                          : 'text-rose-700';
                return (
                <tfoot className="bg-slate-50 border-t border-slate-200 text-xs font-semibold">
                  <tr>
                    <td colSpan={2} className="py-3 px-3.5 text-slate-700 whitespace-nowrap">
                      합계 ({activeMachines.length}대)
                    </td>
                    <td className="py-3 px-2 text-right font-mono-num text-amber-700 whitespace-nowrap">
                      {summary.supplyCount > 0 ? `+${formatNumber(summary.supplyCount)}` : formatNumber(summary.supplyCount)}
                      {summary.initialCount > 0 && (
                        <span className="block text-[10px] font-normal text-blue-600">
                          초기 {formatNumber(summary.initialCount)}
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-2 text-right font-mono-num text-rose-700 whitespace-nowrap">
                      {formatNumber(summary.dispenseCount)}
                    </td>
                    <td className="py-3 px-2.5 text-right font-mono-num text-slate-900 whitespace-nowrap">
                      <span className="block">{formatKRW(summary.revenue)}</span>
                      {showMonthlyCumulative && (
                        <span className="block text-[10px] font-normal text-slate-400 mt-0.5">
                          월 {formatKRW(monthActiveTotals.revenue)}
                        </span>
                      )}
                    </td>
                    <td className={`py-3 px-2 text-right font-mono-num whitespace-nowrap ${totalMarginTone}`}>
                      {totalMarginPct !== null ? `${totalMarginPct.toFixed(1)}%` : '-'}
                    </td>
                    <td
                      className={`py-3 px-3.5 text-right font-mono-num whitespace-nowrap ${
                        summary.profit >= 0 ? 'text-emerald-700' : 'text-rose-700'
                      }`}
                    >
                      <span className="block">{formatKRW(summary.profit)}</span>
                      {showMonthlyCumulative && (
                        <span
                          title={`${currentMonthLabel} 누적 수익금 (매출 ${formatKRW(monthActiveTotals.revenue)} - 투입금 ${formatKRW(monthActiveTotals.inputCost)})`}
                          className="block text-[10px] font-normal text-slate-400 mt-0.5"
                        >
                          월 {formatKRW(monthActiveTotals.profit)}
                        </span>
                      )}
                    </td>
                  </tr>
                </tfoot>
                );
              })()}
            </table>
          </div>
          </>
          )}
        </section>

        {/* Right: Machine Product Input & Dispense + Today's Activity Breakdown */}
        <div
          className={
            isMobileFieldUI
              ? 'space-y-4'
              : isTabletFieldSplit
                ? 'min-w-0 space-y-5'
                : 'xl:col-span-5 space-y-6'
          }
        >
          {/* Machine Panel Wrapper: inline on PC/tablet, full-screen slide-up modal sheet on mobile */}
          <div
            className={
              isMobileFieldUI
                ? mobileSheetOpen
                  ? 'fixed inset-0 z-40 bg-slate-900/55 flex flex-col justify-end'
                  : 'hidden'
                : ''
            }
            onClick={
              isMobileFieldUI
                ? (e) => {
                    if (e.target === e.currentTarget) {
                      flushAllPendingSlotSyncs();
                      setMobileSheetOpen(false);
                    }
                  }
                : undefined
            }
          >
          {/* Machine Product Input & Dispense Form (Visual Machine Cabinet Frame) */}
          <section
            className={(() => {
              const frameStyle =
                selectedMachine?.type === 'single'
                  ? 'bg-gradient-to-b from-sky-100/80 via-sky-50/60 to-blue-50/65 border-2 border-sky-200/95 shadow-[inset_0_2px_0_rgba(255,255,255,0.9),0_4px_14px_rgba(14,165,233,0.10)]'
                  : selectedMachine?.type === 'quad'
                    ? 'bg-gradient-to-b from-emerald-100/65 via-teal-50/55 to-violet-100/65 border-2 border-teal-200/90 shadow-[inset_0_2px_0_rgba(255,255,255,0.9),0_4px_14px_rgba(20,184,166,0.10)]'
                    : selectedMachine?.type === 'rotating'
                      ? 'bg-gradient-to-b from-indigo-50/85 via-white to-sky-50/70 border-2 border-indigo-200/90 shadow-[inset_0_2px_0_rgba(255,255,255,0.9)]'
                      : 'bg-white border border-slate-200';
              return isMobileFieldUI
                ? `max-h-[94dvh] w-full overflow-y-auto clean-scroll rounded-t-2xl shadow-2xl p-4 pb-8 ${frameStyle}`
                : `rounded-2xl p-4 sm:p-5 ${frameStyle}`;
            })()}
          >
            <div
              className={`flex flex-wrap items-center justify-between gap-2 ${
                isMobileFieldUI
                  ? 'sticky -top-4 z-20 -mx-4 -mt-4 px-4 py-3 mb-2 bg-white/95 backdrop-blur border-b border-slate-200/80 rounded-t-2xl'
                  : ''
              }`}
            >
              <div className="flex flex-wrap items-center gap-2 sm:gap-2.5 min-w-0">
                {!isMobileFieldUI && (
                  <h2 className="text-base font-semibold text-slate-900 shrink-0">
                    기계 제품 투입 · 배출
                  </h2>
                )}
                {selectedMachine && (
                  <span
                    className={`inline-flex items-center px-3 py-1 text-xs sm:text-sm font-bold text-white rounded-lg shadow-xs whitespace-nowrap ${
                      selectedMachine.type === 'single'
                        ? 'bg-gradient-to-r from-sky-600 to-blue-600'
                        : selectedMachine.type === 'quad'
                          ? 'bg-gradient-to-r from-teal-600 via-cyan-600 to-violet-600'
                          : selectedMachine.type === 'rotating'
                            ? 'bg-gradient-to-r from-indigo-600 to-blue-600'
                            : 'bg-blue-700'
                    }`}
                  >
                    {selectedMachine.name === `${selectedMachine.id}번`
                      ? `${selectedMachine.id}번 기계 · ${
                          selectedMachine.type === 'single'
                            ? '1종 크레인'
                            : selectedMachine.type === 'quad'
                              ? '4종 크레인'
                              : DAILY_MACHINE_TYPE_LABELS[selectedMachine.type]
                        }`
                      : `${selectedMachine.id}번(${selectedMachine.name}) · ${
                          selectedMachine.type === 'single'
                            ? '1종 크레인'
                            : selectedMachine.type === 'quad'
                              ? '4종 크레인'
                              : DAILY_MACHINE_TYPE_LABELS[selectedMachine.type]
                        }`}
                  </span>
                )}
                {selectedMachine && (
                  <span
                    title={`전일(${prevDateStr}) 기준 · 동일 매장 매출 및 총 배출 수량 합계`}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium font-mono-num tabular-nums text-slate-700 bg-white/90 border border-slate-200/90 rounded-lg whitespace-nowrap"
                  >
                    <span>
                      전일 매출{' '}
                      <strong
                        className={
                          selectedMachinePrevStats.hasRevenue
                            ? 'text-slate-900 font-semibold'
                            : 'text-slate-400 font-normal'
                        }
                      >
                        {selectedMachinePrevStats.hasRevenue
                          ? formatKRW(selectedMachinePrevStats.revenue)
                          : '-'}
                      </strong>
                    </span>
                    <span className="text-slate-300" aria-hidden="true">
                      ·
                    </span>
                    <span>
                      전일 배출{' '}
                      <strong
                        className={
                          selectedMachinePrevStats.hasDispense
                            ? 'text-rose-700 font-semibold'
                            : 'text-slate-400 font-normal'
                        }
                      >
                        {selectedMachinePrevStats.hasDispense
                          ? `${formatNumber(selectedMachinePrevStats.dispenseQty)}개`
                          : '-'}
                      </strong>
                    </span>
                  </span>
                )}
              </div>

              <div className="inline-flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  disabled={!canGoPrevMachine}
                  onClick={() => handleShiftMachine(-1)}
                  title="이전 기계로 이동 (Alt + ↑)"
                  className="inline-flex items-center gap-0.5 px-2.5 py-1.5 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-200 rounded-md transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  <span>이전</span>
                </button>
                <button
                  type="button"
                  disabled={!canGoNextMachine}
                  onClick={() => handleShiftMachine(1)}
                  title="다음 기계로 이동 (Alt + ↓)"
                  className="inline-flex items-center gap-0.5 px-2.5 py-1.5 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-200 rounded-md transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
                >
                  <span>다음</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
                {isMobileFieldUI && (
                  <button
                    type="button"
                    onClick={() => {
                      flushAllPendingSlotSyncs();
                      setMobileSheetOpen(false);
                    }}
                    aria-label="기계 정산 창 닫기"
                    className="ml-1 inline-flex items-center justify-center p-1.5 text-slate-600 bg-white hover:bg-slate-100 border border-slate-200 rounded-md cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>
            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs bg-white/85 border border-slate-200/80 rounded-lg px-3 py-2">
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
            {/* 1-line Monthly Cumulative Scorecard Banner (hidden in field mode) */}
            {!isFieldMode && (
            <div
              title={`보충 원가 ${formatKRW(selectedMachineMonthStats.replenishAmount)} + 초기 세팅 원가 ${formatKRW(selectedMachineMonthStats.initialAmount)} (VAT 포함 사입 실단가 기준)`}
              className="mt-1.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px] bg-white/80 border border-blue-200/70 rounded-lg px-3 py-1.5"
            >
              <span className="font-semibold text-blue-900 whitespace-nowrap">
                {currentMonthLabel} 누적 성적표
              </span>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono-num tabular-nums">
                <span className="text-slate-600 whitespace-nowrap">
                  투입금{' '}
                  <strong className="text-slate-900">
                    {formatKRW(selectedMachineMonthStats.inputCost)}
                  </strong>
                </span>
                <span className="text-slate-300">|</span>
                <span className="text-slate-600 whitespace-nowrap">
                  매출{' '}
                  <strong className="text-slate-900">
                    {formatKRW(selectedMachineMonthStats.revenue)}
                  </strong>
                </span>
                <span className="text-slate-300">|</span>
                <span className="text-slate-600 whitespace-nowrap">
                  수익금{' '}
                  <strong
                    className={
                      selectedMachineMonthStats.profit >= 0
                        ? 'text-emerald-700'
                        : 'text-rose-700'
                    }
                  >
                    {formatKRW(selectedMachineMonthStats.profit)}
                  </strong>
                  <span className="ml-1 text-[10px] text-slate-500">
                    ({selectedMachineMonthStats.marginPct.toFixed(1)}%)
                  </span>
                </span>
              </div>
            </div>
            )}

            <div className="mt-4 space-y-3.5">
              {/* [수량 정산] -> [초기 세팅] Tab Toggle (Non-locker machines; Locker embeds tabs inside selected-slot card) */}
              {!isLockerMachine && (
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
                      ? '수량 정산: 아침 실사를 입력하면 배출수량이 자동 계산되며, 오전·오후·추가 보충수량 합계가 0.5초 뒤 자동 저장됩니다.'
                      : '초기 세팅: 입력 후 0.5초 뒤 자동 저장 · 보관 재고 차감 · 일 수익금 원가 미차감'}
                  </p>
                </div>
              )}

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
                    {selectedMachine.slots.map((s) => {
                      const dateProd = resolveSlotHistoryForDate(
                        s,
                        selectedMachine.id,
                        activeBranch.dailyRecords,
                        dateStr
                      ).productName;
                      const unifiedQty = getSlotUnifiedStock(selectedMachine.id, s, dateProd);
                      return (
                        <option key={s.slotIndex} value={s.slotIndex}>
                          {s.slotIndex}번 칸
                          {dateProd ? ` · ${dateProd} (${unifiedQty}개)` : ' · 비어있음'}
                        </option>
                      );
                    })}
                  </select>
                </div>
              )}

              {isQuadMachine && selectedMachine ? (
                <>
                  {/* 4종 (quad): 2x2 Grid Layout on tablet/PC, 1x4 vertical stack on mobile sheet */}
                  <div
                    className={
                      isMobileFieldUI
                        ? 'grid grid-cols-1 gap-3.5'
                        : 'grid grid-cols-1 sm:grid-cols-2 gap-3'
                    }
                  >
                    {quadSlotsComputed.map((item) => {
                      const {
                        slot,
                        dateProductName,
                        slotPar,
                        productNameVal,
                        autoPrice,
                        unitPriceStr,
                        unitPriceNum,
                        morningAuditStr,
                        isMorningAuditEntered,
                        defaultStartingStock,
                        replenishMorningStr,
                        replenishAfternoonStr,
                        replenishExtraStr,
                        dispenseStr,
                        initialStr,
                        repNum,
                        dispNum,
                        initNum,
                        slotStock,
                        matchedInv,
                        expectedRemaining,
                        warehouseInsufficient,
                        projectedWarehouseQty,
                        dispenseExceeded,
                        replenishAmount,
                        dispenseAmount,
                        initialAmount,
                        errorMsg,
                      } = item;
                      const parKey = getParDraftKey(selectedMachine.id, slot.slotIndex);
                      const displaySlotName =
                        productNameVal.trim() || dateProductName.trim();
                      const mixedItems = resolveMixedItemsForSlot(
                        selectedMachine.id,
                        slot.slotIndex,
                        displaySlotName
                      );
                      const mixedRemainingSum = mixedItems.reduce(
                        (s, m) => s + m.expectedRemaining,
                        0
                      );
                      const totalSlotRemaining = expectedRemaining + mixedRemainingSum;
                      const activeProductCount =
                        (displaySlotName ? 1 : 0) +
                        mixedItems.filter((m) => m.cleanName !== '').length;
                      const isMixedSlot = mixedItems.length > 0;
                      const isEmptyQuadSlot =
                        !dateProductName.trim() &&
                        !productNameVal.trim() &&
                        defaultStartingStock <= 0 &&
                        slotStock <= 0 &&
                        initNum <= 0 &&
                        repNum <= 0 &&
                        !isMixedSlot;
                      const quadNeedsReplenish =
                        !isEmptyQuadSlot &&
                        item.effectivePar > 0 &&
                        totalSlotRemaining < item.effectivePar * 0.5;
                      const quadSettledToday =
                        item.saved.initialQty > 0 ||
                        item.saved.supplyQty > 0 ||
                        item.saved.dispenseQty > 0 ||
                        item.saved.auditNet !== 0 ||
                        Boolean(sameCountCheckedMap[item.scopeKey]) ||
                        mixedItems.some((m) => m.hasSavedAudit);

                      return (
                        <div
                          key={slot.slotIndex}
                          className={`rounded-2xl p-3 space-y-2.5 min-w-0 transition-all ${
                            isEmptyQuadSlot
                              ? 'border-2 border-dashed border-slate-300/80 bg-white/45 opacity-55 hover:opacity-90 focus-within:opacity-100 focus-within:border-solid focus-within:border-teal-400 focus-within:bg-white'
                              : quadNeedsReplenish
                                ? 'border-2 border-amber-400 bg-gradient-to-b from-amber-50/85 via-white to-orange-50/45 shadow-[0_2px_10px_rgba(245,158,11,0.14)]'
                                : 'border-2 border-emerald-200/95 bg-gradient-to-b from-white via-white to-emerald-50/35 shadow-[inset_0_1px_0_rgba(255,255,255,0.95),0_2px_8px_rgba(16,185,129,0.09)]'
                          }`}
                        >
                          {/* Visual Compartment Header: Slot # + Product Name + Hero Stock/Par */}
                          <div className="flex items-start justify-between gap-2 pb-1.5 border-b border-slate-100">
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span
                                  className={`px-1.5 py-0.5 text-[10px] font-bold rounded ${
                                    isEmptyQuadSlot
                                      ? 'bg-slate-200/80 text-slate-600'
                                      : quadNeedsReplenish
                                        ? 'bg-amber-500 text-white'
                                        : 'bg-teal-600 text-white'
                                  }`}
                                >
                                  {slot.slotIndex}번 칸
                                </span>
                                {isMixedSlot && (
                                  <span className="px-1.5 py-0.5 text-[10px] font-bold rounded bg-violet-100 text-violet-800 border border-violet-300 whitespace-nowrap">
                                    {Math.max(2, activeProductCount)}종 혼합
                                  </span>
                                )}
                                {quadNeedsReplenish && (
                                  <span className="px-1.5 py-0.5 text-[10px] font-bold rounded bg-amber-100 text-amber-800 border border-amber-300 whitespace-nowrap">
                                    보충필요
                                  </span>
                                )}
                                {quadSettledToday && (
                                  <span
                                    title="당일 정산 완료"
                                    aria-label="당일 정산 완료"
                                    className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-emerald-500 text-white shrink-0"
                                  >
                                    <Check className="w-2.5 h-2.5 stroke-[3]" />
                                  </span>
                                )}
                              </div>
                              <p
                                className={`mt-1 text-xs font-bold truncate ${
                                  displaySlotName ? 'text-slate-900' : 'text-slate-400'
                                }`}
                                title={displaySlotName || '비어 있음'}
                              >
                                {displaySlotName || '비어 있음'}
                              </p>
                            </div>
                            <div className="flex flex-col items-end shrink-0">
                              <div className="font-mono-num leading-none whitespace-nowrap">
                                <strong
                                  className={`text-lg font-extrabold ${
                                    isEmptyQuadSlot
                                      ? 'text-slate-400'
                                      : totalSlotRemaining < 0
                                        ? 'text-rose-600'
                                        : quadNeedsReplenish
                                          ? 'text-amber-700'
                                          : 'text-emerald-700'
                                  }`}
                                >
                                  {formatNumber(totalSlotRemaining)}
                                </strong>
                                <span className="text-[11px] font-semibold text-slate-500 ml-0.5">
                                  {item.effectivePar > 0
                                    ? `/ ${formatNumber(item.effectivePar)}개`
                                    : '개'}
                                </span>
                              </div>
                              <div className="mt-1 flex items-center gap-1 flex-wrap justify-end">
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleAddMixedRow(selectedMachine.id, slot.slotIndex)
                                  }
                                  className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] font-semibold text-violet-800 bg-violet-50 hover:bg-violet-100 border border-violet-200 rounded transition-colors cursor-pointer whitespace-nowrap"
                                >
                                  <Plus className="w-3 h-3" />
                                  <span>제품 혼합</span>
                                </button>
                                {!isSettlementTab && (
                                  <button
                                    type="button"
                                    disabled={
                                      !dateProductName.trim() &&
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
                            </div>
                          </div>

                          {/* 1행: [제품명] | ([수량 정산]에서만 [세팅갯수: N개]) */}
                          <div className="flex items-center gap-1.5">
                            <div className="flex-1 min-w-0 flex items-center gap-1">
                              <div className="flex-1 min-w-0">
                                <ImeTextInput
                                  value={productNameVal}
                                  onChangeValue={(val) =>
                                    handleSlotProductNameChange(
                                      selectedMachine.id,
                                      slot.slotIndex,
                                      val
                                    )
                                  }
                                  onSelectSuggestion={(item) =>
                                    handleSlotProductNameChange(
                                      selectedMachine.id,
                                      slot.slotIndex,
                                      item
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
                              {(productNameVal.trim() !== '' || dateProductName.trim() !== '') && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleRequestClearProductName(
                                      selectedMachine.id,
                                      formatMachineLabel(selectedMachine),
                                      slot
                                    )
                                  }
                                  title="제품명 비우기"
                                  aria-label={`${slot.slotIndex}번 칸 제품명 비우기`}
                                  className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 border border-slate-200 rounded-lg shrink-0 transition-colors cursor-pointer"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                            {isSettlementTab && (
                              <label className="inline-flex items-center gap-1 px-1.5 py-1 rounded-lg bg-white border border-slate-200 text-[11px] font-mono-num cursor-pointer shrink-0">
                                <span className="text-slate-500 font-sans">세팅갯수</span>
                                <input
                                  id={`quad-par-${selectedMachine.id}-${slot.slotIndex}`}
                                  type="number"
                                  inputMode="numeric"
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
                                  aria-label={`${slot.slotIndex}번 칸 세팅갯수`}
                                  className="w-10 px-1 py-0.5 text-center text-[11px] font-bold text-slate-900 bg-slate-50 hover:bg-blue-50/50 border border-slate-200 hover:border-blue-300 rounded focus:outline-none focus:ring-2 focus:ring-blue-600 focus:bg-white"
                                />
                                <span className="text-slate-500">개</span>
                              </label>
                            )}
                          </div>

                          {isSettlementTab ? (
                            <div className="space-y-2">
                              {/* 2행: [전일 잔여(고정)] | [보관재고] + [아침 실사(빈 칸 기본)] */}
                              <div className="px-2.5 py-2 rounded-lg bg-white border border-slate-200/90 space-y-1.5 text-[11px] font-mono-num">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-slate-600 font-sans">
                                    전일 잔여{' '}
                                    <strong className="font-mono-num text-slate-900">
                                      {formatNumber(defaultStartingStock)}개
                                    </strong>
                                  </span>
                                  <div className="text-right shrink-0">
                                    <span className="text-slate-500 font-sans mr-1">보관재고</span>
                                    <strong
                                      className={
                                        matchedInv && matchedInv.warehouseQty <= 0
                                          ? 'text-rose-600'
                                          : 'text-slate-800'
                                      }
                                    >
                                      {matchedInv ? `${formatNumber(matchedInv.warehouseQty)}개` : '-'}
                                    </strong>
                                  </div>
                                </div>
                                <div className="pt-1.5 border-t border-slate-100 flex items-center justify-between gap-2">
                                  <label
                                    htmlFor={`quad-current-${selectedMachine.id}-${slot.slotIndex}`}
                                    className="text-slate-700 font-sans font-semibold whitespace-nowrap cursor-pointer"
                                  >
                                    아침 실사
                                  </label>
                                  <div className="inline-flex items-center gap-1 shrink-0">
                                    <input
                                      id={`quad-current-${selectedMachine.id}-${slot.slotIndex}`}
                                      type="number"
                                      inputMode="numeric"
                                      min={0}
                                      value={morningAuditStr}
                                      placeholder="미입력"
                                      onFocus={(e) => e.target.select()}
                                      onChange={(e) => {
                                        const raw = e.target.value;
                                        if (raw.trim() === '') {
                                          setSameCountCheckedMap((prev) => {
                                            if (!(item.scopeKey in prev)) return prev;
                                            const next = { ...prev };
                                            delete next[item.scopeKey];
                                            return next;
                                          });
                                          scheduleSlotSync(
                                            selectedMachine.id,
                                            slot.slotIndex,
                                            { currentQty: '' },
                                            { skipDebounce: true }
                                          );
                                          return;
                                        }
                                        const counted = Math.max(0, Math.round(Number(raw) || 0));
                                        const nextDisp = Math.max(0, defaultStartingStock - counted);
                                        if (counted === defaultStartingStock && nextDisp === 0) {
                                          setSameCountCheckedMap((prev) => ({
                                            ...prev,
                                            [item.scopeKey]: String(counted),
                                          }));
                                        } else {
                                          setSameCountCheckedMap((prev) => {
                                            if (!(item.scopeKey in prev)) return prev;
                                            const next = { ...prev };
                                            delete next[item.scopeKey];
                                            return next;
                                          });
                                        }
                                        scheduleSlotSync(selectedMachine.id, slot.slotIndex, {
                                          currentQty: raw,
                                          dispenseQty: String(nextDisp),
                                        });
                                      }}
                                      onBlur={() =>
                                        flushSlotSync(selectedMachine.id, slot.slotIndex)
                                      }
                                      onKeyDown={(e) => {
                                        if (e.key === 'Enter') {
                                          e.preventDefault();
                                          flushSlotSync(selectedMachine.id, slot.slotIndex);
                                          const currentPos = quadSlotsComputed.findIndex(
                                            (s) => s.slot.slotIndex === slot.slotIndex
                                          );
                                          const nextActive = quadSlotsComputed
                                            .slice(currentPos + 1)
                                            .find(
                                              (s) =>
                                                s.productNameVal.trim() !== '' ||
                                                s.dateProductName.trim() !== '' ||
                                                s.defaultStartingStock > 0
                                            );
                                          if (nextActive) {
                                            const nextEl = document.getElementById(
                                              `quad-current-${selectedMachine.id}-${nextActive.slot.slotIndex}`
                                            ) as HTMLInputElement | null;
                                            if (nextEl) {
                                              nextEl.focus();
                                              nextEl.select();
                                              return;
                                            }
                                          }
                                          e.currentTarget.blur();
                                        }
                                      }}
                                      aria-label={`${slot.slotIndex}번 칸 아침 실사`}
                                      className={`w-16 px-1.5 py-0.5 text-center text-xs font-bold rounded focus:outline-none focus:ring-2 focus:ring-blue-600 focus:bg-white placeholder:font-normal placeholder:text-slate-400 ${
                                        isMorningAuditEntered
                                          ? 'text-blue-700 bg-blue-50/60 border border-blue-300'
                                          : 'text-slate-700 bg-slate-50 border border-dashed border-slate-300'
                                      }`}
                                    />
                                    <span className="text-slate-600">개</span>
                                  </div>
                                </div>
                              </div>

                              {/* 3행: [배출수량] (자동 계산 + 직접 수정 가능) */}
                              <div className="bg-rose-50/40 border border-rose-200/70 rounded-lg px-2.5 py-2 space-y-1">
                                <div className="flex items-center justify-between gap-2">
                                  <label
                                    htmlFor={`quad-dispense-${selectedMachine.id}-${slot.slotIndex}`}
                                    className="text-[11px] font-semibold text-rose-900 whitespace-nowrap"
                                  >
                                    배출수량
                                  </label>
                                  <div className="inline-flex items-center gap-1">
                                    <input
                                      id={`quad-dispense-${selectedMachine.id}-${slot.slotIndex}`}
                                      type="number"
                                      inputMode="numeric"
                                      min={0}
                                      value={dispenseStr}
                                      onFocus={(e) => e.target.select()}
                                      onChange={(e) => {
                                        const raw = e.target.value;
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
                                      className="w-16 px-1.5 py-1 text-center text-xs font-mono-num bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-rose-600"
                                    />
                                    <span className="text-[11px] text-slate-600">개</span>
                                  </div>
                                </div>
                                {!isFieldMode && (
                                <div className="flex items-center justify-between text-[10px] font-mono-num text-slate-500">
                                  <span>사입 단가 {formatKRW(unitPriceNum)}</span>
                                  <strong className="text-rose-800">
                                    총합 {formatKRW(dispenseAmount)}
                                  </strong>
                                </div>
                                )}
                              </div>

                              {/* 4행: [보충수량 3타임: 오전 / 오후 / 추가] */}
                              <div className="bg-amber-50/40 border border-amber-200/70 rounded-lg px-2.5 py-2 space-y-1.5">
                                <div className="flex items-center justify-between gap-1 text-[11px]">
                                  <div className="flex items-center gap-1.5 min-w-0">
                                    <span className="font-semibold text-amber-900 whitespace-nowrap">
                                      보충수량
                                    </span>
                                    <button
                                      type="button"
                                      disabled={item.effectivePar <= 0}
                                      title={
                                        item.effectivePar > 0
                                          ? `세팅갯수(${item.effectivePar}개) - 기준 잔여(${
                                              isMorningAuditEntered && item.morningAuditNum !== null
                                                ? item.morningAuditNum
                                                : defaultStartingStock
                                            }개) 부족분을 오전에 입력`
                                          : '세팅갯수를 1개 이상 입력하면 사용할 수 있습니다'
                                      }
                                      onClick={() => {
                                        const baseRem =
                                          isMorningAuditEntered && item.morningAuditNum !== null
                                            ? item.morningAuditNum
                                            : defaultStartingStock;
                                        const fillQty = Math.max(0, item.effectivePar - baseRem);
                                        scheduleSlotSync(selectedMachine.id, slot.slotIndex, {
                                          replenishMorning: String(fillQty),
                                        });
                                      }}
                                      className="px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 bg-white hover:bg-amber-100 border border-amber-300 rounded transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
                                    >
                                      세팅맞춤
                                    </button>
                                  </div>
                                  <span className="font-mono-num font-bold text-amber-800 whitespace-nowrap">
                                    총 {formatNumber(repNum)}개
                                  </span>
                                </div>
                                <div className="grid grid-cols-3 gap-1.5">
                                  {(
                                    [
                                      { field: 'replenishMorning' as const, label: '오전', value: replenishMorningStr },
                                      { field: 'replenishAfternoon' as const, label: '오후', value: replenishAfternoonStr },
                                      { field: 'replenishExtra' as const, label: '추가', value: replenishExtraStr },
                                    ]
                                  ).map((slotBox) => (
                                    <div key={slotBox.field} className="min-w-0">
                                      <label
                                        htmlFor={`quad-${slotBox.field}-${selectedMachine.id}-${slot.slotIndex}`}
                                        className="block text-[10px] font-medium text-amber-900/80 text-center mb-0.5"
                                      >
                                        {slotBox.label}
                                      </label>
                                      <input
                                        id={`quad-${slotBox.field}-${selectedMachine.id}-${slot.slotIndex}`}
                                        type="number"
                                        inputMode="numeric"
                                        min={0}
                                        value={slotBox.value}
                                        placeholder="0"
                                        onFocus={(e) => e.target.select()}
                                        onChange={(e) => {
                                          const raw = e.target.value;
                                          scheduleSlotSync(
                                            selectedMachine.id,
                                            slot.slotIndex,
                                            { [slotBox.field]: raw }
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
                                        aria-label={`${slot.slotIndex}번 칸 보충 ${slotBox.label}`}
                                        className="w-full px-1 py-1 text-center text-xs font-mono-num font-semibold text-slate-900 bg-white border border-amber-200/90 rounded-md focus:outline-none focus:ring-2 focus:ring-amber-600 placeholder:text-slate-300"
                                      />
                                    </div>
                                  ))}
                                </div>
                                {!isFieldMode && (
                                <div className="flex items-center justify-between text-[10px] font-mono-num text-slate-500">
                                  <span>사입 단가 {formatKRW(unitPriceNum)}</span>
                                  <strong className="text-amber-800">
                                    총합 {formatKRW(replenishAmount)}
                                  </strong>
                                </div>
                                )}
                              </div>

                              {/* 5행: [반영 후 기계수량: N개] */}
                              <div className="flex items-center justify-between gap-1.5 px-2.5 py-1.5 rounded-lg bg-white border border-slate-200/90 text-[11px] font-mono-num">
                                <span className="text-slate-600 font-sans font-medium">
                                  반영 후 기계수량
                                </span>
                                <strong
                                  className={`text-xs ${
                                    expectedRemaining < 0
                                      ? 'text-rose-600'
                                      : 'text-emerald-700'
                                  }`}
                                >
                                  {formatNumber(expectedRemaining)}개
                                </strong>
                              </div>
                            </div>
                          ) : (
                            <div className="space-y-2">
                              {/* 2단: [초기 세팅 수량] | [사입 단가(자동)] | [초기 세팅 총합] */}
                              <div className="grid grid-cols-3 gap-1.5 items-end bg-blue-50/40 border border-blue-200/70 rounded-lg px-2 py-2">
                                <div className="min-w-0">
                                  <label className="block text-[10px] font-medium text-blue-800 mb-1 whitespace-nowrap truncate">
                                    초기 세팅 수량
                                  </label>
                                  <input
                                    type="number"
                                    inputMode="numeric"
                                    min={0}
                                    value={initialStr}
                                    onFocus={(e) => e.target.select()}
                                    onChange={(e) => {
                                      const raw = e.target.value;
                                      scheduleSlotSync(
                                        selectedMachine.id,
                                        slot.slotIndex,
                                        { initialQty: raw },
                                        {
                                          skipDebounce:
                                            raw === '' ||
                                            (raw === '0' && item.saved.initialQty === 0),
                                          immediate:
                                            raw === '0' && item.saved.initialQty > 0,
                                        }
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
                                    aria-label={`${slot.slotIndex}번 칸 초기 세팅 수량`}
                                    className="w-full px-1.5 py-1 text-center text-xs font-mono-num bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                                  />
                                </div>
                                <div className="min-w-0">
                                  <label className="block text-[10px] font-medium text-slate-600 mb-1 whitespace-nowrap truncate">
                                    사입 단가{autoPrice !== null ? '(자동)' : ''}
                                  </label>
                                  <input
                                    type="number"
                                    inputMode="numeric"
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
                                    className="w-full px-1.5 py-1 text-right text-xs font-mono-num bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                                  />
                                </div>
                                <div className="min-w-0 text-right">
                                  <span className="block text-[10px] font-medium text-slate-500 mb-1 whitespace-nowrap truncate">
                                    초기 세팅 총합
                                  </span>
                                  <div className="py-1 text-xs font-bold font-mono-num text-blue-700 truncate">
                                    {formatKRW(initialAmount)}
                                  </div>
                                </div>
                              </div>

                              {/* 3단: [반영 후 기계수량: n개] */}
                              <div className="flex items-center justify-between gap-1.5 px-2.5 py-1.5 rounded-lg bg-white border border-slate-200/90 text-[11px] font-mono-num">
                                <span className="text-slate-600 font-sans font-medium">
                                  반영 후 기계수량
                                </span>
                                <strong className="text-xs text-blue-700">
                                  {formatNumber(expectedRemaining)}개
                                </strong>
                              </div>
                            </div>
                          )}

                          {(errorMsg || dispenseExceeded) && (
                            <p className="text-[11px] font-medium text-rose-600 bg-rose-50 border border-rose-200 rounded px-2 py-1">
                              {errorMsg || '배출수량이 전일 잔여와 보충수량 합계를 초과했습니다.'}
                            </p>
                          )}
                          {(warehouseInsufficient || (matchedInv && matchedInv.warehouseQty < 0)) && (
                            <p className="text-[11px] font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-1">
                              창고 재고 부족 ({formatNumber(projectedWarehouseQty)}개) · 사입/재고관리에서 보정 필요
                            </p>
                          )}
                          <MixedSlotItemsSection
                            machineId={selectedMachine.id}
                            slotIndex={slot.slotIndex}
                            variant="compact"
                            isSettlementTab={isSettlementTab}
                            isFieldMode={isFieldMode}
                            items={mixedItems}
                            knownProducts={knownProducts}
                            onChangeDraft={scheduleMixedItemSync}
                            onChangeProductName={handleChangeMixedProductName}
                            onFlush={flushMixedItemSync}
                            onFocusField={handleMixedFocusField}
                            onBlurField={handleMixedBlurField}
                            onMorningAuditChange={handleMixedMorningAuditChange}
                            onRemove={(mixedItem) =>
                              handleRemoveMixedItem(
                                selectedMachine.id,
                                slot.slotIndex,
                                mixedItem
                              )
                            }
                          />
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
              ) : isLockerMachine && selectedMachine && selectedSlot && singleComputed ? (
                (() => {
                  const {
                    scopeKey,
                    saved,
                    dateProductName,
                    slotPar,
                    productNameVal,
                    cleanName,
                    slotAliasVal,
                    cleanAlias,
                    autoPrice,
                    unitPriceStr,
                    unitPriceNum,
                    currentQtyStr,
                    currentNum,
                    defaultStartingStock,
                    replenishStr,
                    dispenseStr,
                    initialStr,
                    repNum,
                    dispNum,
                    initNum,
                    slotStock,
                    expectedRemaining,
                    matchedInv,
                    warehouseInsufficient,
                    projectedWarehouseQty,
                    dispenseExceeded,
                    errorMsg,
                  } = singleComputed;

                  const parKey = getParDraftKey(selectedMachine.id, selectedSlot.slotIndex);
                  const activeDraft = slotDrafts[scopeKey];
                  const isPendingSync = Boolean(
                    activeDraft && Object.keys(activeDraft).length > 0
                  );
                  const hasProductOrStock =
                    Boolean(dateProductName.trim()) ||
                    Boolean(cleanName) ||
                    slotStock > 0;
                  const lockerCurrentQty = Math.max(0, expectedRemaining);
                  const canDispenseOne = Boolean(cleanName) && lockerCurrentQty >= 1;
                  const canDispenseAndReplenish =
                    Boolean(cleanName) && lockerCurrentQty >= 1;
                  const canFillToOne = Boolean(cleanName) && currentNum < 1;

                  const lockerInitialDisplay =
                    activeDraft?.initialQty !== undefined
                      ? activeDraft.initialQty
                      : saved.initialQty > 0
                        ? String(saved.initialQty)
                        : '1';
                  const lockerInitialNum = Math.max(
                    0,
                    Math.round(Number(lockerInitialDisplay) || 0)
                  );
                  const lockerParDisplay =
                    parDrafts[parKey] !== undefined
                      ? parDrafts[parKey]
                      : activeDraft?.parLevel !== undefined
                        ? activeDraft.parLevel
                        : slotPar > 0
                          ? String(slotPar)
                          : '1';

                  const handleLockerProductNameInput = (val: string) => {
                    const matchedPrice = lookupProductUnitPrice(val, state);
                    if (val.trim() === '' && dateProductName.trim() !== '') {
                      scheduleSlotSync(
                        selectedMachine.id,
                        selectedSlot.slotIndex,
                        { productName: '' },
                        { skipDebounce: true }
                      );
                      return;
                    }
                    if (
                      !isSettlementTab &&
                      saved.initialQty === 0 &&
                      slotStock === 0 &&
                      val.trim() !== ''
                    ) {
                      scheduleSlotSync(selectedMachine.id, selectedSlot.slotIndex, {
                        productName: val,
                        initialQty:
                          activeDraft?.initialQty !== undefined
                            ? activeDraft.initialQty
                            : '1',
                        parLevel:
                          activeDraft?.parLevel !== undefined
                            ? activeDraft.parLevel
                            : '1',
                        ...(matchedPrice !== null
                          ? { unitPrice: String(matchedPrice) }
                          : {}),
                      });
                      return;
                    }
                    handleSlotProductNameChange(
                      selectedMachine.id,
                      selectedSlot.slotIndex,
                      val
                    );
                  };

                  const handleLockerNewProductSupply = () => {
                    if (slotStock > 0) {
                      openRecallModal(
                        selectedMachine.id,
                        formatMachineLabel(selectedMachine),
                        selectedSlot
                      );
                      return;
                    }
                    if (hasProductOrStock) {
                      clearSlotTimersAndDraft(
                        selectedMachine.id,
                        selectedSlot.slotIndex
                      );
                      onRecallSlotToWarehouse(
                        dateStr,
                        selectedMachine.id,
                        selectedSlot.slotIndex,
                        0
                      );
                    }
                  };

                  return (
                    <div className="space-y-3.5">
                      <LockerMinimap
                        slots={lockerSlotsMeta}
                        selectedSlotIndex={selectedSlot.slotIndex}
                        zoneFilter={lockerZoneFilter}
                        onZoneFilterChange={setLockerZoneFilter}
                        onSelectSlot={handleSlotSelectChange}
                      />

                      {/* Dedicated 1-Slot-1-Product Settlement / Initial Setup Card */}
                      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                        {/* Card Header: Slot Number · Product Name + Tabs */}
                        <div className="px-3.5 py-2.5 bg-slate-50/90 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="text-sm font-bold text-slate-900 whitespace-nowrap">
                              {selectedSlot.slotIndex}번 칸
                            </span>
                            {(cleanAlias || cleanName) && (
                              <>
                                <span className="text-slate-300" aria-hidden="true">
                                  ·
                                </span>
                                <span className="text-xs font-medium truncate text-slate-700">
                                  {cleanAlias
                                    ? `${cleanAlias}${cleanName ? ` (${cleanName})` : ''}`
                                    : cleanName}
                                </span>
                              </>
                            )}
                          </div>

                          <div
                            className="inline-flex items-center gap-1 p-0.5 bg-slate-200/75 rounded-lg shrink-0"
                            role="tablist"
                            aria-label="관물대 칸 정산 유형 선택"
                          >
                            <button
                              type="button"
                              role="tab"
                              aria-selected={isSettlementTab}
                              onClick={() => {
                                flushAllPendingSlotSyncs();
                                setPanelTab('settlement');
                              }}
                              className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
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
                              className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                                !isSettlementTab
                                  ? 'bg-blue-600 text-white shadow-xs'
                                  : 'text-slate-600 hover:text-slate-900'
                              }`}
                            >
                              초기 세팅
                            </button>
                          </div>
                        </div>

                        <div className="p-3.5 space-y-3">
                          {/* Product Name Input */}
                          <div className="space-y-1">
                            <div className="flex items-center justify-between gap-2">
                              <label className="block text-[11px] font-medium text-slate-600">
                                제품명
                              </label>
                              {matchedInv?.isLockerPool && (
                                <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-pink-50 text-pink-700 border border-pink-200 whitespace-nowrap">
                                  관물대 공용
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-1.5">
                              <div className="flex-1 min-w-0">
                                <ImeTextInput
                                  value={productNameVal}
                                  onChangeValue={handleLockerProductNameInput}
                                  onSelectSuggestion={handleLockerProductNameInput}
                                  onBlurCommit={() =>
                                    flushSlotSync(selectedMachine.id, selectedSlot.slotIndex)
                                  }
                                  suggestions={knownProducts}
                                  placeholder="제품명 입력 (예: 산리오 피규어)"
                                  ariaLabel={`${selectedSlot.slotIndex}번 칸 제품명`}
                                  className="w-full px-3 py-1.5 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                                />
                              </div>
                              {(productNameVal.trim() !== '' || dateProductName.trim() !== '') && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleRequestClearProductName(
                                      selectedMachine.id,
                                      formatMachineLabel(selectedMachine),
                                      selectedSlot
                                    )
                                  }
                                  aria-label={`${selectedSlot.slotIndex}번 칸 제품명 비우기`}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-rose-700 bg-white hover:bg-rose-50 border border-slate-200 hover:border-rose-200 rounded-lg shrink-0 transition-colors cursor-pointer whitespace-nowrap"
                                >
                                  <X className="w-3.5 h-3.5" />
                                  <span>비우기</span>
                                </button>
                              )}
                            </div>
                          </div>

                          {/* Optional Slot Display Alias Input */}
                          <div className="space-y-1">
                            <label className="block text-[11px] font-medium text-slate-600">
                              칸 표시용 별칭(선택)
                            </label>
                            <ImeTextInput
                              value={slotAliasVal}
                              onChangeValue={(val) => {
                                const draftInitNum =
                                  activeDraft?.initialQty !== undefined &&
                                  activeDraft.initialQty.trim() !== ''
                                    ? Math.max(0, Math.round(Number(activeDraft.initialQty) || 0))
                                    : 0;
                                const shouldDeferSync =
                                  !isSettlementTab &&
                                  saved.initialQty === 0 &&
                                  draftInitNum === 0;
                                scheduleSlotSync(
                                  selectedMachine.id,
                                  selectedSlot.slotIndex,
                                  { slotAlias: val },
                                  { skipDebounce: shouldDeferSync }
                                );
                              }}
                              onBlurCommit={() =>
                                flushSlotSync(selectedMachine.id, selectedSlot.slotIndex)
                              }
                              placeholder="예: 산리오 가습기 (미니맵 표시용)"
                              ariaLabel={`${selectedSlot.slotIndex}번 칸 표시용 별칭`}
                              className="w-full px-3 py-1.5 text-xs bg-pink-50/35 border border-pink-200/80 rounded-lg focus:outline-none focus:ring-2 focus:ring-pink-400"
                            />
                            <p className="text-[10px] text-slate-400">
                              비워두면 제품명이 미니맵에 표시됩니다. 재고·원가는 원본 제품명 기준입니다.
                            </p>
                          </div>

                          {isSettlementTab ? (
                            <>
                              {/* Top Info Row: [전일 잔여] | [보관재고] | [현장 실사 수량] */}
                              <div className="grid grid-cols-3 gap-2 bg-slate-50 border border-slate-200/80 rounded-lg px-3 py-2 text-xs items-center">
                                <div>
                                  <span className="block text-[11px] text-slate-500">
                                    전일 잔여
                                  </span>
                                  <strong className="font-mono-num text-sm text-slate-900">
                                    {formatNumber(defaultStartingStock)}개
                                  </strong>
                                </div>
                                <div className="text-center border-x border-slate-200/80 px-1">
                                  <span className="block text-[11px] text-slate-500">
                                    보관재고
                                  </span>
                                  <strong
                                    className={`font-mono-num text-sm ${
                                      matchedInv && matchedInv.warehouseQty <= 0
                                        ? 'text-rose-600'
                                        : 'text-slate-900'
                                    }`}
                                  >
                                    {matchedInv
                                      ? `${formatNumber(matchedInv.warehouseQty)}개`
                                      : '-'}
                                  </strong>
                                </div>
                                <div className="flex flex-col items-end">
                                  <label
                                    htmlFor={`locker-current-${selectedMachine.id}-${selectedSlot.slotIndex}`}
                                    className="text-[11px] font-semibold text-blue-800 whitespace-nowrap"
                                  >
                                    현장 실사 수량
                                  </label>
                                  <div className="inline-flex items-center gap-1 mt-0.5">
                                    <input
                                      id={`locker-current-${selectedMachine.id}-${selectedSlot.slotIndex}`}
                                      type="number"
                                      inputMode="numeric"
                                      min={0}
                                      value={currentQtyStr}
                                      onFocus={(e) => e.target.select()}
                                      onChange={(e) => {
                                        const raw = e.target.value;
                                        if (raw.trim() === '') {
                                          scheduleSlotSync(
                                            selectedMachine.id,
                                            selectedSlot.slotIndex,
                                            { currentQty: raw },
                                            { skipDebounce: true }
                                          );
                                          return;
                                        }
                                        const counted = Math.max(
                                          0,
                                          Math.round(Number(raw) || 0)
                                        );
                                        const nextDisp = Math.max(
                                          0,
                                          defaultStartingStock - counted
                                        );
                                        scheduleSlotSync(
                                          selectedMachine.id,
                                          selectedSlot.slotIndex,
                                          {
                                            currentQty: raw,
                                            dispenseQty: String(nextDisp),
                                          }
                                        );
                                      }}
                                      onBlur={() =>
                                        flushSlotSync(
                                          selectedMachine.id,
                                          selectedSlot.slotIndex
                                        )
                                      }
                                      onKeyDown={(e) => {
                                        if (e.key === 'Enter') {
                                          e.preventDefault();
                                          e.currentTarget.blur();
                                        }
                                      }}
                                      aria-label="관물대 현장 실사 수량"
                                      className="w-14 px-1.5 py-0.5 text-center text-sm font-bold font-mono-num text-blue-700 bg-white border border-blue-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                                    />
                                    <span className="text-slate-600 text-[11px]">개</span>
                                  </div>
                                </div>
                              </div>

                              {/* 4 One-Click Quick Action Buttons */}
                              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                                <button
                                  type="button"
                                  aria-disabled={!canDispenseOne}
                                  onClick={() => {
                                    if (!cleanName) {
                                      showLockerFeedback('제품명을 먼저 입력해주세요.');
                                      return;
                                    }
                                    if (lockerCurrentQty < 1) {
                                      showLockerFeedback('현재 칸에 배출할 재고가 없습니다.');
                                      return;
                                    }
                                    scheduleSlotSync(
                                      selectedMachine.id,
                                      selectedSlot.slotIndex,
                                      {
                                        dispenseQty: String(dispNum + 1),
                                        currentQty: undefined,
                                      }
                                    );
                                    showLockerFeedback(
                                      `${selectedSlot.slotIndex}번 칸 배출 +1 반영됨 (반영 후 ${Math.max(0, lockerCurrentQty - 1)}개)`
                                    );
                                  }}
                                  className={`px-2 py-2 rounded-lg text-[11px] font-semibold leading-tight text-center text-rose-800 bg-rose-50 hover:bg-rose-100 border border-rose-200 transition-colors cursor-pointer ${
                                    !canDispenseOne ? 'opacity-45' : ''
                                  }`}
                                >
                                  배출
                                  <span className="block text-[10px] font-medium text-rose-600 mt-0.5">
                                    (1개 빠짐)
                                  </span>
                                </button>

                                <button
                                  type="button"
                                  aria-disabled={!canDispenseAndReplenish}
                                  onClick={() => {
                                    if (!cleanName) {
                                      showLockerFeedback('제품명을 먼저 입력해주세요.');
                                      return;
                                    }
                                    if (lockerCurrentQty < 1) {
                                      showLockerFeedback('현재 칸에 배출할 재고가 없습니다.');
                                      return;
                                    }
                                    scheduleSlotSync(
                                      selectedMachine.id,
                                      selectedSlot.slotIndex,
                                      {
                                        dispenseQty: String(dispNum + 1),
                                        replenishQty: String(repNum + 1),
                                        currentQty: undefined,
                                      }
                                    );
                                    showLockerFeedback(
                                      `${selectedSlot.slotIndex}번 칸 배출 +1 · 동일제품 보충 +1 반영됨 (잔여 ${lockerCurrentQty}개 유지)`
                                    );
                                  }}
                                  className={`px-2 py-2 rounded-lg text-[11px] font-semibold leading-tight text-center text-blue-800 bg-blue-50 hover:bg-blue-100 border border-blue-200 transition-colors cursor-pointer ${
                                    !canDispenseAndReplenish ? 'opacity-45' : ''
                                  }`}
                                >
                                  배출 후
                                  <span className="block text-[10px] font-medium text-blue-600 mt-0.5">
                                    동일제품 보충
                                  </span>
                                </button>

                                <button
                                  type="button"
                                  disabled={!canFillToOne}
                                  onClick={() => {
                                    scheduleSlotSync(
                                      selectedMachine.id,
                                      selectedSlot.slotIndex,
                                      {
                                        replenishQty: String(Math.max(0, 1 - currentNum)),
                                      }
                                    );
                                  }}
                                  className="px-2 py-2 rounded-lg text-[11px] font-semibold leading-tight text-center text-amber-900 bg-amber-50 hover:bg-amber-100 border border-amber-200 transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                                >
                                  세팅(1개)
                                  <span className="block text-[10px] font-medium text-amber-700 mt-0.5">
                                    맞추기
                                  </span>
                                </button>

                                <button
                                  type="button"
                                  disabled={!hasProductOrStock}
                                  onClick={handleLockerNewProductSupply}
                                  className="px-2 py-2 rounded-lg text-[11px] font-semibold leading-tight text-center text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                                >
                                  <span className="inline-flex items-center justify-center gap-1">
                                    <PackagePlus className="w-3 h-3 shrink-0" />
                                    <span>새제품 공급</span>
                                  </span>
                                  <span className="block text-[10px] font-medium text-teal-600 mt-0.5">
                                    {slotStock > 0 ? '회수 후 비우기' : '빈 칸 리셋'}
                                  </span>
                                </button>
                              </div>

                              {/* Secondary Manual Inputs (0 or 1, no +5/+10 buttons) */}
                              <div className="grid grid-cols-2 gap-2">
                                <div className="flex items-center justify-between gap-2 bg-rose-50/40 border border-rose-200/70 rounded-lg px-2.5 py-2">
                                  <div className="min-w-0">
                                    <label
                                      htmlFor={`locker-dispense-${selectedMachine.id}-${selectedSlot.slotIndex}`}
                                      className="block text-xs font-semibold text-rose-900"
                                    >
                                      배출수량
                                    </label>
                                    <span className="text-[10px] font-mono-num text-rose-700/80">
                                      {formatKRW(dispNum * unitPriceNum)}
                                    </span>
                                  </div>
                                  <input
                                    id={`locker-dispense-${selectedMachine.id}-${selectedSlot.slotIndex}`}
                                    type="number"
                                    inputMode="numeric"
                                    min={0}
                                    value={dispenseStr}
                                    onFocus={(e) => e.target.select()}
                                    onChange={(e) => {
                                      const raw = e.target.value;
                                      if (raw.trim() === '') {
                                        scheduleSlotSync(
                                          selectedMachine.id,
                                          selectedSlot.slotIndex,
                                          { dispenseQty: raw },
                                          { skipDebounce: true }
                                        );
                                        return;
                                      }
                                      const nextDisp = Math.max(
                                        0,
                                        Math.round(Number(raw) || 0)
                                      );
                                      const nextCounted = Math.max(
                                        0,
                                        defaultStartingStock - nextDisp
                                      );
                                      scheduleSlotSync(
                                        selectedMachine.id,
                                        selectedSlot.slotIndex,
                                        {
                                          dispenseQty: raw,
                                          currentQty: String(nextCounted),
                                        }
                                      );
                                    }}
                                    onBlur={() =>
                                      flushSlotSync(
                                        selectedMachine.id,
                                        selectedSlot.slotIndex
                                      )
                                    }
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter') {
                                        e.preventDefault();
                                        e.currentTarget.blur();
                                      }
                                    }}
                                    placeholder="0"
                                    aria-label="배출수량"
                                    className="w-14 px-2 py-1 text-center text-sm font-mono-num font-semibold bg-white border border-rose-200 rounded-md focus:outline-none focus:ring-2 focus:ring-rose-600 shrink-0"
                                  />
                                </div>

                                <div className="flex items-center justify-between gap-2 bg-amber-50/40 border border-amber-200/70 rounded-lg px-2.5 py-2">
                                  <div className="min-w-0">
                                    <label
                                      htmlFor={`locker-replenish-${selectedMachine.id}-${selectedSlot.slotIndex}`}
                                      className="block text-xs font-semibold text-amber-900"
                                    >
                                      보충수량
                                    </label>
                                    <span className="text-[10px] font-mono-num text-amber-700/80">
                                      {formatKRW(repNum * unitPriceNum)}
                                    </span>
                                  </div>
                                  <input
                                    id={`locker-replenish-${selectedMachine.id}-${selectedSlot.slotIndex}`}
                                    type="number"
                                    inputMode="numeric"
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
                                      flushSlotSync(
                                        selectedMachine.id,
                                        selectedSlot.slotIndex
                                      )
                                    }
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter') {
                                        e.preventDefault();
                                        e.currentTarget.blur();
                                      }
                                    }}
                                    placeholder="0"
                                    aria-label="보충수량"
                                    className="w-14 px-2 py-1 text-center text-sm font-mono-num font-semibold bg-white border border-amber-200 rounded-md focus:outline-none focus:ring-2 focus:ring-amber-600 shrink-0"
                                  />
                                </div>
                              </div>

                              {/* Bottom Summary Row */}
                              <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 border border-slate-200/80 rounded-lg px-3 py-2 text-xs">
                                <span className="text-slate-700 font-medium">
                                  반영 후 기계수량:{' '}
                                  <strong
                                    className={`font-mono-num text-sm ${
                                      expectedRemaining < 0
                                        ? 'text-rose-600'
                                        : expectedRemaining === 0
                                          ? 'text-slate-500'
                                          : 'text-emerald-700'
                                    }`}
                                  >
                                    {formatNumber(expectedRemaining)}개
                                  </strong>
                                </span>
                                <span
                                  className={`text-[11px] font-medium ${
                                    errorMsg
                                      ? 'text-rose-600'
                                      : isPendingSync
                                        ? 'text-amber-700'
                                        : 'text-emerald-700'
                                  }`}
                                >
                                  {errorMsg
                                    ? '저장 오류 확인 필요'
                                    : isPendingSync
                                      ? '0.5초 후 자동 저장 중...'
                                      : '실시간 자동 저장됨 (0.5초)'}
                                </span>
                              </div>

                              {(errorMsg || dispenseExceeded) && (
                                <p className="text-xs font-medium text-rose-600 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
                                  {errorMsg || '배출수량이 전일 잔여와 보충수량 합계보다 많아 반영할 수 없습니다.'}
                                </p>
                              )}
                              {(warehouseInsufficient || (matchedInv && matchedInv.warehouseQty < 0)) && (
                                <p className="text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                                  창고 재고 부족 ({formatNumber(projectedWarehouseQty)}개) · 사입/재고관리에서 보정 필요
                                </p>
                              )}
                            </>
                          ) : (
                            <>
                              {/* Locker Initial Setup Tab (default 1 / 1) */}
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[11px] text-slate-500">
                                  관물대 기본값: 초기 세팅 1개 · 세팅갯수 1개
                                </span>
                                <button
                                  type="button"
                                  disabled={!hasProductOrStock}
                                  onClick={handleLockerNewProductSupply}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-md transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap"
                                >
                                  <PackagePlus className="w-3.5 h-3.5" />
                                  <span>새제품 공급</span>
                                </button>
                              </div>

                              <div className="grid grid-cols-3 gap-2 items-end bg-blue-50/40 border border-blue-200/70 rounded-lg px-3 py-2.5">
                                <div>
                                  <label
                                    htmlFor={`locker-init-${selectedMachine.id}-${selectedSlot.slotIndex}`}
                                    className="block text-[11px] font-medium text-slate-700 mb-1 whitespace-nowrap"
                                  >
                                    초기 세팅 수량
                                  </label>
                                  <input
                                    id={`locker-init-${selectedMachine.id}-${selectedSlot.slotIndex}`}
                                    type="number"
                                    inputMode="numeric"
                                    min={0}
                                    value={lockerInitialDisplay}
                                    onFocus={(e) => e.target.select()}
                                    onChange={(e) => {
                                      const raw = e.target.value;
                                      scheduleSlotSync(
                                        selectedMachine.id,
                                        selectedSlot.slotIndex,
                                        { initialQty: raw },
                                        {
                                          skipDebounce:
                                            raw === '' ||
                                            (raw === '0' && saved.initialQty === 0),
                                          immediate:
                                            raw === '0' && saved.initialQty > 0,
                                        }
                                      );
                                    }}
                                    onBlur={() =>
                                      flushSlotSync(
                                        selectedMachine.id,
                                        selectedSlot.slotIndex
                                      )
                                    }
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter') {
                                        e.preventDefault();
                                        e.currentTarget.blur();
                                      }
                                    }}
                                    className="w-full px-2 py-1.5 text-center text-sm font-mono-num bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                                  />
                                </div>

                                <div>
                                  <label
                                    htmlFor={`locker-par-${selectedMachine.id}-${selectedSlot.slotIndex}`}
                                    className="block text-[11px] font-medium text-slate-700 mb-1 whitespace-nowrap"
                                  >
                                    세팅갯수
                                  </label>
                                  <input
                                    id={`locker-par-${selectedMachine.id}-${selectedSlot.slotIndex}`}
                                    type="number"
                                    inputMode="numeric"
                                    min={0}
                                    value={lockerParDisplay}
                                    onFocus={(e) => e.target.select()}
                                    onChange={(e) =>
                                      handleParInputChange(
                                        selectedMachine.id,
                                        selectedSlot.slotIndex,
                                        e.target.value
                                      )
                                    }
                                    onBlur={() =>
                                      flushParSync(
                                        selectedMachine.id,
                                        selectedSlot.slotIndex
                                      )
                                    }
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter') {
                                        e.preventDefault();
                                        e.currentTarget.blur();
                                      }
                                    }}
                                    className="w-full px-2 py-1.5 text-center text-sm font-mono-num bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                                  />
                                </div>

                                <div>
                                  <label
                                    htmlFor={`locker-price-${selectedMachine.id}-${selectedSlot.slotIndex}`}
                                    className="block text-[11px] font-medium text-slate-700 mb-1 whitespace-nowrap truncate"
                                  >
                                    사입 단가{autoPrice !== null ? '(자동)' : ''}
                                  </label>
                                  <input
                                    id={`locker-price-${selectedMachine.id}-${selectedSlot.slotIndex}`}
                                    type="number"
                                    inputMode="numeric"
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
                                      flushSlotSync(
                                        selectedMachine.id,
                                        selectedSlot.slotIndex
                                      )
                                    }
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter') {
                                        e.preventDefault();
                                        e.currentTarget.blur();
                                      }
                                    }}
                                    placeholder={autoPrice !== null ? String(autoPrice) : '0'}
                                    className="w-full px-2 py-1.5 text-right text-sm font-mono-num bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                                  />
                                </div>
                              </div>

                              <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 border border-slate-200/80 rounded-lg px-3 py-2 text-xs font-mono-num">
                                <span className="text-slate-600 font-sans">
                                  초기 세팅 총합{' '}
                                  <strong className="font-mono-num text-blue-700">
                                    {formatKRW(
                                      (saved.initialQty > 0 ||
                                      activeDraft?.initialQty !== undefined
                                        ? initNum
                                        : lockerInitialNum) * unitPriceNum
                                    )}
                                  </strong>
                                </span>
                                <span className="text-slate-600 font-sans">
                                  반영 후 기계수량:{' '}
                                  <strong className="font-mono-num text-blue-700">
                                    {formatNumber(
                                      saved.initialQty > 0 ||
                                        activeDraft?.initialQty !== undefined
                                        ? expectedRemaining
                                        : defaultStartingStock +
                                            lockerInitialNum -
                                            dispNum +
                                            repNum
                                    )}
                                    개
                                  </strong>
                                </span>
                              </div>

                              <div className="flex justify-end text-[11px]">
                                <span
                                  className={`font-medium ${
                                    errorMsg
                                      ? 'text-rose-600'
                                      : isPendingSync
                                        ? 'text-amber-700'
                                        : 'text-emerald-700'
                                  }`}
                                >
                                  {errorMsg
                                    ? '저장 오류 확인 필요'
                                    : isPendingSync
                                      ? '0.5초 후 자동 저장 중...'
                                      : '실시간 자동 저장됨 (0.5초)'}
                                </span>
                              </div>

                              {errorMsg && (
                                <p className="text-xs font-medium text-rose-600 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
                                  {errorMsg}
                                </p>
                              )}
                              {(warehouseInsufficient || (matchedInv && matchedInv.warehouseQty < 0)) && (
                                <p className="text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                                  창고 재고 부족 ({formatNumber(projectedWarehouseQty)}개) · 사입/재고관리에서 보정 필요
                                </p>
                              )}
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })()
              ) : (
                selectedMachine &&
                selectedSlot &&
                singleComputed && (() => {
                  const {
                    dateProductName,
                    slotPar,
                    effectivePar,
                    productNameVal,
                    autoPrice,
                    unitPriceStr,
                    unitPriceNum,
                    morningAuditStr,
                    isMorningAuditEntered,
                    defaultStartingStock,
                    replenishMorningStr,
                    replenishAfternoonStr,
                    replenishExtraStr,
                    dispenseStr,
                    initialStr,
                    repNum,
                    dispNum,
                    initNum,
                    slotStock,
                    expectedRemaining,
                    matchedInv,
                    warehouseInsufficient,
                    projectedWarehouseQty,
                    dispenseExceeded,
                    errorMsg,
                  } = singleComputed;
                  const parKey = getParDraftKey(selectedMachine.id, selectedSlot.slotIndex);

                  const singleDisplayName =
                    productNameVal.trim() || dateProductName.trim();
                  const canMixSingleSlot = selectedMachine.type === 'single';
                  const singleMixedItems = canMixSingleSlot
                    ? resolveMixedItemsForSlot(
                        selectedMachine.id,
                        selectedSlot.slotIndex,
                        singleDisplayName
                      )
                    : [];
                  const singleMixedRemainingSum = singleMixedItems.reduce(
                    (s, m) => s + m.expectedRemaining,
                    0
                  );
                  const singleTotalRemaining = expectedRemaining + singleMixedRemainingSum;
                  const singleActiveProductCount =
                    (singleDisplayName ? 1 : 0) +
                    singleMixedItems.filter((m) => m.cleanName !== '').length;
                  const isMixedSingleSlot = singleMixedItems.length > 0;
                  const isEmptySingleSlot =
                    !dateProductName.trim() &&
                    !productNameVal.trim() &&
                    defaultStartingStock <= 0 &&
                    slotStock <= 0 &&
                    initNum <= 0 &&
                    repNum <= 0 &&
                    !isMixedSingleSlot;
                  const singleNeedsReplenish =
                    !isEmptySingleSlot &&
                    effectivePar > 0 &&
                    singleTotalRemaining < effectivePar * 0.5;
                  const singleSettledToday =
                    singleComputed.saved.initialQty > 0 ||
                    singleComputed.saved.supplyQty > 0 ||
                    singleComputed.saved.dispenseQty > 0 ||
                    singleComputed.saved.auditNet !== 0 ||
                    Boolean(sameCountCheckedMap[singleComputed.scopeKey]) ||
                    singleMixedItems.some((m) => m.hasSavedAudit);

                  return (
                    <div
                      className={`rounded-2xl p-4 space-y-3.5 transition-all ${
                        isEmptySingleSlot
                          ? 'border-2 border-dashed border-slate-300/80 bg-white/55'
                          : singleNeedsReplenish
                            ? 'border-2 border-amber-400 bg-gradient-to-b from-amber-50/80 via-white to-orange-50/40 shadow-[0_2px_10px_rgba(245,158,11,0.14)]'
                            : selectedMachine.type === 'rotating'
                              ? 'border-2 border-indigo-200 bg-gradient-to-b from-white via-white to-indigo-50/35 shadow-[inset_0_1px_0_rgba(255,255,255,0.95),0_2px_8px_rgba(99,102,241,0.08)]'
                              : 'border-2 border-sky-200/95 bg-gradient-to-b from-white via-white to-sky-50/35 shadow-[inset_0_1px_0_rgba(255,255,255,0.95),0_2px_8px_rgba(14,165,233,0.09)]'
                      }`}
                    >
                      {/* Visual Compartment Showcase Header: Product + Hero Remaining/Par Readout */}
                      <div className="flex items-start justify-between gap-3 pb-2.5 border-b border-slate-100">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span
                              className={`px-2 py-0.5 text-[11px] font-bold rounded ${
                                isEmptySingleSlot
                                  ? 'bg-slate-200/80 text-slate-600'
                                  : singleNeedsReplenish
                                    ? 'bg-amber-500 text-white'
                                    : selectedMachine.type === 'rotating'
                                      ? 'bg-indigo-600 text-white'
                                      : 'bg-sky-600 text-white'
                              }`}
                            >
                              {selectedSlot.slotIndex}번 칸
                            </span>
                            {isMixedSingleSlot && (
                              <span className="px-1.5 py-0.5 text-[10px] font-bold rounded bg-violet-100 text-violet-800 border border-violet-300 whitespace-nowrap">
                                {Math.max(2, singleActiveProductCount)}종 혼합
                              </span>
                            )}
                            {singleNeedsReplenish && (
                              <span className="px-1.5 py-0.5 text-[10px] font-bold rounded bg-amber-100 text-amber-800 border border-amber-300 whitespace-nowrap">
                                보충필요
                              </span>
                            )}
                            {singleSettledToday && (
                              <span
                                title="당일 정산 완료"
                                aria-label="당일 정산 완료"
                                className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-emerald-500 text-white shrink-0"
                              >
                                <Check className="w-2.5 h-2.5 stroke-[3]" />
                              </span>
                            )}
                          </div>
                          <p
                            className={`mt-1.5 text-sm font-bold truncate ${
                              singleDisplayName ? 'text-slate-900' : 'text-slate-400'
                            }`}
                          >
                            {singleDisplayName || '비어 있음'}
                          </p>
                        </div>
                        <div className="flex flex-col items-end shrink-0">
                          <div className="text-right font-mono-num leading-none">
                            <strong
                              className={`text-2xl font-extrabold ${
                                isEmptySingleSlot
                                  ? 'text-slate-400'
                                  : singleTotalRemaining < 0
                                    ? 'text-rose-600'
                                    : singleNeedsReplenish
                                      ? 'text-amber-700'
                                      : 'text-emerald-700'
                              }`}
                            >
                              {formatNumber(singleTotalRemaining)}
                            </strong>
                            <span className="text-xs font-semibold text-slate-500 ml-1">
                              {effectivePar > 0
                                ? `/ ${formatNumber(effectivePar)}개`
                                : '개'}
                            </span>
                          </div>
                          {canMixSingleSlot && (
                            <button
                              type="button"
                              onClick={() =>
                                handleAddMixedRow(
                                  selectedMachine.id,
                                  selectedSlot.slotIndex
                                )
                              }
                              className="mt-1.5 inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold text-violet-800 bg-violet-50 hover:bg-violet-100 border border-violet-200 rounded-md transition-colors cursor-pointer whitespace-nowrap"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              <span>제품 혼합</span>
                            </button>
                          )}
                        </div>
                      </div>

                      {/* 1행: [제품명] | ([수량 정산] 1종만 [세팅갯수: N개] 노출) */}
                      <div className="space-y-1.5">
                        {!isSettlementTab && (
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-medium text-slate-700">제품명</span>
                            <button
                              type="button"
                              disabled={
                                !dateProductName.trim() &&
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
                          </div>
                        )}
                        <div className="flex items-center gap-2">
                          <div className="flex-1 min-w-0 flex items-center gap-1.5">
                            <div className="flex-1 min-w-0">
                              <ImeTextInput
                                value={productNameVal}
                                onChangeValue={(val) =>
                                  handleSlotProductNameChange(
                                    selectedMachine.id,
                                    selectedSlot.slotIndex,
                                    val
                                  )
                                }
                                onSelectSuggestion={(item) =>
                                  handleSlotProductNameChange(
                                    selectedMachine.id,
                                    selectedSlot.slotIndex,
                                    item
                                  )
                                }
                                onBlurCommit={() =>
                                  flushSlotSync(selectedMachine.id, selectedSlot.slotIndex)
                                }
                                suggestions={knownProducts}
                                placeholder="제품명 입력 (예: 산리오 시나모롤 키링)"
                                ariaLabel="제품명"
                                className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                              />
                            </div>
                            {(productNameVal.trim() !== '' || dateProductName.trim() !== '') && (
                              <button
                                type="button"
                                onClick={() =>
                                  handleRequestClearProductName(
                                    selectedMachine.id,
                                    formatMachineLabel(selectedMachine),
                                    selectedSlot
                                  )
                                }
                                aria-label="제품명 비우기"
                                className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-medium text-slate-600 hover:text-rose-700 bg-white hover:bg-rose-50 border border-slate-200 hover:border-rose-200 rounded-lg shrink-0 transition-colors cursor-pointer whitespace-nowrap"
                              >
                                <X className="w-3.5 h-3.5" />
                                <span>비우기</span>
                              </button>
                            )}
                          </div>
                          {isSettlementTab && isBaselineMachine && (
                            <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-xs font-mono-num cursor-pointer shrink-0">
                              <span className="text-slate-600 font-sans font-medium">
                                세팅갯수
                              </span>
                              <input
                                id={`single-par-${selectedMachine.id}-${selectedSlot.slotIndex}`}
                                type="number"
                                inputMode="numeric"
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
                                aria-label="1종 세팅갯수"
                                className="w-12 px-1 py-0.5 text-center text-xs font-bold text-slate-900 bg-white border border-slate-200 hover:border-blue-300 rounded focus:outline-none focus:ring-2 focus:ring-blue-600"
                              />
                              <span className="text-slate-500">개</span>
                            </label>
                          )}
                        </div>
                      </div>

                      {isSettlementTab ? (
                        <>
                          {/* 2행: [전일 잔여(고정)] | [보관재고] + [아침 실사(빈 칸 기본)] */}
                          <div className="bg-slate-50 border border-slate-200/80 rounded-lg px-3 py-2.5 space-y-2 text-xs font-mono-num">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-slate-600 font-sans">
                                전일 잔여{' '}
                                <strong className="text-sm font-mono-num text-slate-900">
                                  {formatNumber(defaultStartingStock)}개
                                </strong>
                              </span>
                              <div className="text-right shrink-0">
                                <span className="text-slate-500 font-sans mr-1.5">보관재고</span>
                                <strong
                                  className={`text-sm ${
                                    matchedInv && matchedInv.warehouseQty <= 0
                                      ? 'text-rose-600'
                                      : 'text-slate-900'
                                  }`}
                                >
                                  {matchedInv ? `${formatNumber(matchedInv.warehouseQty)}개` : '-'}
                                </strong>
                              </div>
                            </div>
                            <div className="pt-2 border-t border-slate-200/70 flex items-center justify-between gap-2">
                              <label
                                htmlFor={`single-current-${selectedMachine.id}-${selectedSlot.slotIndex}`}
                                className="text-slate-700 font-sans font-semibold whitespace-nowrap cursor-pointer"
                              >
                                아침 실사
                              </label>
                              <div className="inline-flex items-center gap-1.5 shrink-0">
                                <input
                                  id={`single-current-${selectedMachine.id}-${selectedSlot.slotIndex}`}
                                  type="number"
                                  inputMode="numeric"
                                  min={0}
                                  value={morningAuditStr}
                                  placeholder="미입력"
                                  onFocus={(e) => e.target.select()}
                                  onChange={(e) => {
                                    const raw = e.target.value;
                                    const sk = singleComputed.scopeKey;
                                    if (raw.trim() === '') {
                                      setSameCountCheckedMap((prev) => {
                                        if (!(sk in prev)) return prev;
                                        const next = { ...prev };
                                        delete next[sk];
                                        return next;
                                      });
                                      scheduleSlotSync(
                                        selectedMachine.id,
                                        selectedSlot.slotIndex,
                                        { currentQty: '' },
                                        { skipDebounce: true }
                                      );
                                      return;
                                    }
                                    const counted = Math.max(0, Math.round(Number(raw) || 0));
                                    const nextDisp = Math.max(0, defaultStartingStock - counted);
                                    if (counted === defaultStartingStock && nextDisp === 0) {
                                      setSameCountCheckedMap((prev) => ({
                                        ...prev,
                                        [sk]: String(counted),
                                      }));
                                    } else {
                                      setSameCountCheckedMap((prev) => {
                                        if (!(sk in prev)) return prev;
                                        const next = { ...prev };
                                        delete next[sk];
                                        return next;
                                      });
                                    }
                                    scheduleSlotSync(selectedMachine.id, selectedSlot.slotIndex, {
                                      currentQty: raw,
                                      dispenseQty: String(nextDisp),
                                    });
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
                                  aria-label="아침 실사"
                                  className={`w-[76px] px-2 py-1 text-center text-sm font-bold rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:bg-white shrink-0 placeholder:font-normal placeholder:text-xs placeholder:text-slate-400 ${
                                    isMorningAuditEntered
                                      ? 'text-blue-700 bg-white border border-blue-300'
                                      : 'text-slate-700 bg-white border border-dashed border-slate-300'
                                  }`}
                                />
                                <span className="text-slate-600">개</span>
                              </div>
                            </div>
                          </div>

                          {/* 3행: [배출수량] (자동 계산 + 직접 수정 가능) */}
                          <div className="bg-rose-50/40 border border-rose-200/70 rounded-lg px-3 py-2.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <label
                                  htmlFor={`single-dispense-${selectedMachine.id}-${selectedSlot.slotIndex}`}
                                  className="text-xs font-semibold text-rose-900 w-14 shrink-0"
                                >
                                  배출수량
                                </label>
                                <input
                                  id={`single-dispense-${selectedMachine.id}-${selectedSlot.slotIndex}`}
                                  type="number"
                                  inputMode="numeric"
                                  min={0}
                                  value={dispenseStr}
                                  onFocus={(e) => e.target.select()}
                                  onChange={(e) => {
                                    const raw = e.target.value;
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
                                  className="w-[72px] px-2 py-1.5 text-center text-sm font-mono-num bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-rose-600"
                                />
                                <span className="text-xs text-slate-600">개</span>
                              </div>
                              {!isFieldMode && (
                              <div className="text-right font-mono-num text-xs ml-auto">
                                <span className="text-slate-500">
                                  사입 단가 {formatKRW(unitPriceNum)}
                                </span>
                                <span className="mx-1.5 text-slate-300">·</span>
                                <strong className="text-rose-800">
                                  총합 {formatKRW(dispNum * unitPriceNum)}
                                </strong>
                              </div>
                              )}
                            </div>
                          </div>

                          {/* 4행: [보충수량 3타임: 오전 / 오후 / 추가] */}
                          <div className="bg-amber-50/40 border border-amber-200/70 rounded-lg px-3 py-2.5 space-y-2">
                            <div className="flex items-center justify-between gap-2 text-xs">
                              <div className="flex items-center gap-1.5 min-w-0">
                                <span className="font-semibold text-amber-900 whitespace-nowrap">
                                  보충수량 (오전 · 오후 · 추가)
                                </span>
                                <button
                                  type="button"
                                  disabled={effectivePar <= 0}
                                  title={
                                    effectivePar > 0
                                      ? `세팅갯수(${effectivePar}개) - 기준 잔여(${
                                          isMorningAuditEntered &&
                                          singleComputed.morningAuditNum !== null
                                            ? singleComputed.morningAuditNum
                                            : defaultStartingStock
                                        }개) 부족분을 오전에 입력`
                                      : '세팅갯수를 1개 이상 입력하면 사용할 수 있습니다'
                                  }
                                  onClick={() => {
                                    const baseRem =
                                      isMorningAuditEntered &&
                                      singleComputed.morningAuditNum !== null
                                        ? singleComputed.morningAuditNum
                                        : defaultStartingStock;
                                    const fillQty = Math.max(0, effectivePar - baseRem);
                                    scheduleSlotSync(selectedMachine.id, selectedSlot.slotIndex, {
                                      replenishMorning: String(fillQty),
                                    });
                                  }}
                                  className="px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 bg-white hover:bg-amber-100 border border-amber-300 rounded transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
                                >
                                  세팅맞춤
                                </button>
                              </div>
                              <span className="font-mono-num font-bold text-amber-800 whitespace-nowrap">
                                총 보충 {formatNumber(repNum)}개
                              </span>
                            </div>
                            <div className="grid grid-cols-3 gap-2">
                              {(
                                [
                                  { field: 'replenishMorning' as const, label: '오전', value: replenishMorningStr },
                                  { field: 'replenishAfternoon' as const, label: '오후', value: replenishAfternoonStr },
                                  { field: 'replenishExtra' as const, label: '추가', value: replenishExtraStr },
                                ]
                              ).map((slotBox) => (
                                <div key={slotBox.field} className="min-w-0">
                                  <label
                                    htmlFor={`single-${slotBox.field}-${selectedMachine.id}-${selectedSlot.slotIndex}`}
                                    className="block text-[11px] font-medium text-amber-900/85 text-center mb-1"
                                  >
                                    {slotBox.label}
                                  </label>
                                  <input
                                    id={`single-${slotBox.field}-${selectedMachine.id}-${selectedSlot.slotIndex}`}
                                    type="number"
                                    inputMode="numeric"
                                    min={0}
                                    value={slotBox.value}
                                    placeholder="0"
                                    onFocus={(e) => e.target.select()}
                                    onChange={(e) => {
                                      const raw = e.target.value;
                                      scheduleSlotSync(
                                        selectedMachine.id,
                                        selectedSlot.slotIndex,
                                        { [slotBox.field]: raw }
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
                                    aria-label={`보충 ${slotBox.label}`}
                                    className="w-full px-2 py-1.5 text-center text-sm font-mono-num font-semibold text-slate-900 bg-white border border-amber-200 rounded-md focus:outline-none focus:ring-2 focus:ring-amber-600 placeholder:text-slate-300"
                                  />
                                </div>
                              ))}
                            </div>
                            {!isFieldMode && (
                            <div className="flex items-center justify-end font-mono-num text-xs">
                              <span className="text-slate-500">
                                사입 단가 {formatKRW(unitPriceNum)}
                              </span>
                              <span className="mx-1.5 text-slate-300">·</span>
                              <strong className="text-amber-800">
                                총합 {formatKRW(repNum * unitPriceNum)}
                              </strong>
                            </div>
                            )}
                          </div>

                          {/* 5행: [반영 후 기계수량: N개] */}
                          <div className="bg-slate-50 border border-slate-200/80 rounded-lg px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs">
                            <span className="text-slate-600 font-medium">
                              반영 후 기계수량
                            </span>
                            <strong
                              className={`text-sm font-mono-num ${
                                expectedRemaining < 0
                                  ? 'text-rose-600'
                                  : 'text-emerald-700'
                              }`}
                            >
                              {formatNumber(expectedRemaining)}개
                            </strong>
                          </div>

                          {(errorMsg || dispenseExceeded) && (
                            <p className="text-xs font-medium text-rose-600 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
                              {errorMsg || '배출수량이 전일 잔여와 보충수량 합계보다 많아 반영할 수 없습니다.'}
                            </p>
                          )}
                          {(warehouseInsufficient || (matchedInv && matchedInv.warehouseQty < 0)) && (
                            <p className="text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                              창고 재고 부족 ({formatNumber(projectedWarehouseQty)}개) · 사입/재고관리에서 보정 필요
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
                                  inputMode="numeric"
                                  min={0}
                                  value={initialStr}
                                  onFocus={(e) => e.target.select()}
                                  onChange={(e) => {
                                    const raw = e.target.value;
                                    scheduleSlotSync(
                                      selectedMachine.id,
                                      selectedSlot.slotIndex,
                                      { initialQty: raw },
                                      {
                                        skipDebounce:
                                          raw === '' ||
                                          (raw === '0' && singleComputed.saved.initialQty === 0),
                                        immediate:
                                          raw === '0' && singleComputed.saved.initialQty > 0,
                                      }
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
                                  inputMode="numeric"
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
                            <span className="text-slate-500 font-sans">반영 후 기계수량</span>
                            <strong className="text-blue-700">
                              {formatNumber(expectedRemaining)}개
                            </strong>
                          </div>

                          {errorMsg && (
                            <p className="text-xs font-medium text-rose-600 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
                              {errorMsg}
                            </p>
                          )}
                          {(warehouseInsufficient || (matchedInv && matchedInv.warehouseQty < 0)) && (
                            <p className="text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                              창고 재고 부족 ({formatNumber(projectedWarehouseQty)}개) · 사입/재고관리에서 보정 필요
                            </p>
                          )}
                        </>
                      )}
                      {canMixSingleSlot && (
                        <MixedSlotItemsSection
                          machineId={selectedMachine.id}
                          slotIndex={selectedSlot.slotIndex}
                          variant="full"
                          isSettlementTab={isSettlementTab}
                          isFieldMode={isFieldMode}
                          items={singleMixedItems}
                          knownProducts={knownProducts}
                          onChangeDraft={scheduleMixedItemSync}
                          onChangeProductName={handleChangeMixedProductName}
                          onFlush={flushMixedItemSync}
                          onFocusField={handleMixedFocusField}
                          onBlurField={handleMixedBlurField}
                          onMorningAuditChange={handleMixedMorningAuditChange}
                          onRemove={(mixedItem) =>
                            handleRemoveMixedItem(
                              selectedMachine.id,
                              selectedSlot.slotIndex,
                              mixedItem
                            )
                          }
                        />
                      )}
                    </div>
                  );
                })()
              )}
            </div>
          </section>
          </div>

          {/* Today's Input & Dispense List (hidden in compact field mode for focus) */}
          {!isFieldMode && (
          <>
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
                      const supplyTimeSlot = parseSupplyTimeSlot(log);
                      const supplyBadgeLabel = supplyTimeSlot
                        ? SUPPLY_SLOT_MEMOS[supplyTimeSlot]
                        : '[보충]';
                      const hideMemoLine =
                        Boolean(supplyTimeSlot) &&
                        (log.memo || '').trim() === SUPPLY_SLOT_MEMOS[supplyTimeSlot!];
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
                                <span className="px-1.5 py-0.5 text-[10px] font-semibold rounded bg-amber-50 text-amber-700 border border-amber-200 whitespace-nowrap">
                                  {supplyBadgeLabel}
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 font-medium text-slate-900">
                            {log.productName}
                            {log.memo && !hideMemoLine && (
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
                    <span className="text-slate-800 font-medium truncate inline-flex items-center gap-1.5">
                      <span className="truncate">{p.productName}</span>
                      {p.isOpeningStock && (
                        <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-slate-100 text-slate-600 border border-slate-200 whitespace-nowrap shrink-0">
                          기초
                        </span>
                      )}
                      {p.supplier ? (
                        <span className="text-slate-500 shrink-0">· {p.supplier}</span>
                      ) : null}
                    </span>
                    <span className="font-mono-num text-slate-600 shrink-0">
                      {formatNumber(p.quantity)}개 · {formatKRW(p.totalAmount)}
                      {p.isOpeningStock ? ' (지출 제외)' : ''}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
          </>
          )}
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
                  당일 매출 및 투입 · 배출 초기화 확인
                </h3>
                <p className="text-xs font-medium text-slate-800 leading-relaxed">
                  해당 날짜의 모든 기계 매출 입력값을 0원으로 초기화하시겠습니까?
                </p>
                <p className="text-[11px] text-slate-500 leading-relaxed">
                  <strong>{dateStr}</strong> 날짜의 투입 · 배출 내역도 함께 초기화되며 관련 기계 수량이 되돌려집니다.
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
                      inputMode="numeric"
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

      {/* Clear Product Name / Slot Reset Confirmation Modal */}
      {clearProductModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="clear-product-modal-title"
        >
          <div className="bg-white border border-slate-200 rounded-xl shadow-xl max-w-md w-full p-5 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-lg bg-amber-50 border border-amber-200 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-4 h-4 text-amber-600" />
              </div>
              <div className="space-y-1 min-w-0">
                <h3 id="clear-product-modal-title" className="text-sm font-bold text-slate-900">
                  제품명 삭제 · 칸 비우기 확인
                </h3>
                <p className="text-xs text-slate-700 leading-relaxed">
                  <strong>{clearProductModal.slotIndex}번 칸</strong>의{' '}
                  <strong>&apos;{clearProductModal.productName}&apos;</strong> 제품명을 삭제하시겠습니까?
                  {(clearProductModal.currentSlotQty > 0 || clearProductModal.dayLogsCount > 0) && (
                    <span className="text-slate-600">
                      {' '}
                      (현재 수량 {formatNumber(clearProductModal.currentSlotQty)}개 · 당일 로그{' '}
                      {clearProductModal.dayLogsCount}건이 남아있어 재고/이월 계산에 영향을 줄 수 있습니다.)
                    </span>
                  )}
                </p>
              </div>
            </div>

            {clearProductModal.hasEarlierCarryover && (
              <div className="px-3 py-2 rounded-lg bg-amber-50 border border-amber-200 text-[11px] text-amber-900 leading-relaxed">
                전일부터 이월된 재고가 남아 있는 칸입니다. 이력을 안전하게 마감하려면{' '}
                <strong>[칸 초기화(회수 처리 후 비움)]</strong>을 선택하는 것을 권장합니다.
              </div>
            )}

            <div className="space-y-2.5 bg-slate-50 border border-slate-200 rounded-lg p-3 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-600">회수 처리 시 창고 복귀 수량</span>
                <div className="flex items-center gap-1">
                  <input
                    type="number"
                    inputMode="numeric"
                    min={0}
                    value={clearRecallQtyInput}
                    onFocus={(e) => e.currentTarget.select()}
                    onChange={(e) => setClearRecallQtyInput(e.target.value)}
                    aria-label="회수 수량"
                    className="w-16 px-2 py-1 text-right text-xs font-bold font-mono-num text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600"
                  />
                  <span className="text-slate-600">개</span>
                </div>
              </div>

              {clearProductModal.slotAlias && (
                <label className="flex items-center gap-2 pt-2 border-t border-slate-200 text-[11px] text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={clearAliasChecked}
                    onChange={(e) => setClearAliasChecked(e.target.checked)}
                    className="rounded border-slate-300 text-blue-600 cursor-pointer"
                  />
                  <span>
                    칸 표시용 별칭(<strong>{clearProductModal.slotAlias}</strong>)도 함께 초기화
                  </span>
                </label>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setClearProductModal(null)}
                className="px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg cursor-pointer"
              >
                취소
              </button>
              <button
                type="button"
                onClick={() => {
                  clearSlotTimersAndDraft(
                    clearProductModal.machineId,
                    clearProductModal.slotIndex
                  );
                  onClearSlotProductName(
                    dateStr,
                    clearProductModal.machineId,
                    clearProductModal.slotIndex,
                    {
                      mode: 'name-only',
                      clearAlias: clearAliasChecked,
                    }
                  );
                  setClearProductModal(null);
                }}
                className="px-3 py-2 text-xs font-semibold text-slate-800 bg-amber-100 hover:bg-amber-200 border border-amber-300 rounded-lg cursor-pointer whitespace-nowrap"
              >
                제품명만 비우기
              </button>
              <button
                type="button"
                onClick={() => {
                  const qty = Math.max(0, Math.round(Number(clearRecallQtyInput) || 0));
                  clearSlotTimersAndDraft(
                    clearProductModal.machineId,
                    clearProductModal.slotIndex
                  );
                  onClearSlotProductName(
                    dateStr,
                    clearProductModal.machineId,
                    clearProductModal.slotIndex,
                    {
                      mode: 'reset-with-recall',
                      clearAlias: clearAliasChecked,
                      recallQty: qty,
                    }
                  );
                  setClearProductModal(null);
                }}
                className="px-3 py-2 text-xs font-semibold text-white bg-teal-600 hover:bg-teal-700 rounded-lg cursor-pointer whitespace-nowrap"
              >
                칸 초기화(회수 처리 후 비움)
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Undo Toast for instant draft-only clears */}
      {undoClearToast && (
        <div
          role="status"
          className="fixed bottom-5 left-1/2 -translate-x-1/2 z-50 flex items-center gap-3 px-4 py-2.5 bg-slate-900 text-white text-xs rounded-xl shadow-lg"
        >
          <span>
            {undoClearToast.slotIndex}번 칸의 &apos;{undoClearToast.previousProductName}&apos;
            제품명을 비웠습니다.
          </span>
          <button
            type="button"
            onClick={() => {
              if (undoClearTimerRef.current !== null) {
                window.clearTimeout(undoClearTimerRef.current);
                undoClearTimerRef.current = null;
              }
              scheduleSlotSync(
                undoClearToast.machineId,
                undoClearToast.slotIndex,
                {
                  productName: undoClearToast.previousProductName,
                  ...(undoClearToast.previousSlotAlias
                    ? { slotAlias: undoClearToast.previousSlotAlias }
                    : {}),
                },
                { skipDebounce: true }
              );
              setUndoClearToast(null);
            }}
            className="px-2 py-1 text-[11px] font-semibold text-amber-300 hover:text-amber-200 underline underline-offset-2 cursor-pointer whitespace-nowrap"
          >
            되돌리기
          </button>
        </div>
      )}

      {/* Terminal Revenue Excel Import Preview & Verification Modal */}
      {revenueImportPreview && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="revenue-excel-modal-title"
        >
          <div className="bg-white border border-slate-200 rounded-xl shadow-xl max-w-2xl w-full p-5 space-y-4 max-h-[90vh] flex flex-col">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="w-9 h-9 rounded-lg bg-emerald-50 border border-emerald-200 flex items-center justify-center shrink-0">
                  <FileSpreadsheet className="w-4 h-4 text-emerald-700" />
                </div>
                <div>
                  <h3
                    id="revenue-excel-modal-title"
                    className="text-sm font-bold text-slate-900"
                  >
                    매출 엑셀 불러오기 확인
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5 break-all">
                    파일: {revenueImportPreview.fileName}
                    {revenueImportPreview.excelStoreDisplay && (
                      <> · 조회매장: {revenueImportPreview.excelStoreDisplay}</>
                    )}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setRevenueImportPreview(null)}
                aria-label="닫기"
                className="p-1 text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {(revenueImportPreview.dateMismatch ||
              revenueImportPreview.storeMismatch ||
              !revenueImportPreview.excelDateDisplay) && (
              <div className="space-y-2">
                {revenueImportPreview.dateMismatch && (
                  <div className="flex items-start gap-2.5 p-3 rounded-lg bg-rose-50 border border-rose-300 text-xs text-rose-800">
                    <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                    <div>
                      <strong className="font-bold">조회일자 불일치 경고:</strong> 엑셀 조회일자(
                      <span className="font-mono-num font-semibold">
                        {revenueImportPreview.excelDateDisplay}
                      </span>
                      )가 현재 화면 날짜(
                      <span className="font-mono-num font-semibold">{dateStr}</span>
                      )와 다릅니다. 잘못된 날짜에 매출이 입력될 수 있으니 확인 후 적용하세요.
                    </div>
                  </div>
                )}

                {revenueImportPreview.storeMismatch && (
                  <div className="flex items-start gap-2.5 p-3 rounded-lg bg-amber-50 border border-amber-300 text-xs text-amber-900">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    <div>
                      <strong className="font-bold">조회매장 불일치 경고:</strong> 엑셀 조회매장(
                      <span className="font-semibold">
                        {revenueImportPreview.excelStoreDisplay}
                      </span>
                      )이 현재 선택된 매장(
                      <span className="font-semibold">
                        {activeBranch.name || state.storeName}
                      </span>
                      )과 다릅니다.
                    </div>
                  </div>
                )}

                {!revenueImportPreview.excelDateDisplay && (
                  <div className="flex items-start gap-2.5 p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-800">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    <span>
                      엑셀 상단에서 조회일자 정보를 찾지 못했습니다. 현재 선택한 날짜(
                      <strong className="font-mono-num">{dateStr}</strong>)의 정산 파일인지 확인해주세요.
                    </span>
                  </div>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 bg-slate-50 border border-slate-200 rounded-lg p-3.5 text-xs">
              <div>
                <span className="text-slate-500 block">엑셀 조회일자</span>
                <strong
                  className={`font-mono-num text-sm mt-0.5 block ${
                    revenueImportPreview.dateMismatch ? 'text-rose-700' : 'text-slate-900'
                  }`}
                >
                  {revenueImportPreview.excelDateDisplay || '미확인'}
                </strong>
              </div>
              <div>
                <span className="text-slate-500 block">추출된 총 매칭 건수</span>
                <strong className="font-mono-num text-sm text-slate-900 mt-0.5 block">
                  {formatNumber(revenueImportPreview.matchedEntries.length)}건
                  {revenueImportPreview.ignoredCount > 0 && (
                    <span className="text-[11px] font-normal text-slate-500 ml-1">
                      (미등록 {formatNumber(revenueImportPreview.ignoredCount)}건 제외)
                    </span>
                  )}
                </strong>
              </div>
              <div>
                <span className="text-slate-500 block">엑셀 총 매출 합계</span>
                <strong className="font-mono-num text-sm text-blue-700 mt-0.5 block">
                  {formatKRW(revenueImportPreview.matchedTotalRevenue)}
                </strong>
              </div>
            </div>

            <div className="border border-slate-200 rounded-lg overflow-hidden flex-1 min-h-0 flex flex-col">
              <div className="overflow-y-auto max-h-64">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 sticky top-0">
                    <tr>
                      <th className="py-2 px-3 text-left font-medium">매칭 기계</th>
                      <th className="py-2 px-3 text-left font-medium">단말기명</th>
                      <th className="py-2 px-3 text-right font-medium">기존 매출</th>
                      <th className="py-2 px-3 text-right font-medium">적용 매출</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {revenueImportPreview.matchedEntries.map((entry) => (
                      <tr key={entry.machineId} className="hover:bg-slate-50/70">
                        <td className="py-2 px-3 font-medium text-slate-900 whitespace-nowrap">
                          {entry.machineLabel}
                          {!entry.active && (
                            <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-500">
                              미사용
                            </span>
                          )}
                        </td>
                        <td className="py-2 px-3 text-slate-600">{entry.terminalName}</td>
                        <td className="py-2 px-3 text-right font-mono-num text-slate-400">
                          {entry.previousAmount > 0 ? formatKRW(entry.previousAmount) : '-'}
                        </td>
                        <td className="py-2 px-3 text-right font-mono-num font-semibold text-slate-900">
                          {formatKRW(entry.amount)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 pt-1">
              <span className="text-[11px] text-slate-500">
                적용 시 <strong className="font-mono-num text-slate-700">{dateStr}</strong> 매출에 반영되며 자동 저장됩니다.
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setRevenueImportPreview(null)}
                  className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors cursor-pointer"
                >
                  취소
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const nextMap: Record<number, number> = {};
                    for (const entry of revenueImportPreview.matchedEntries) {
                      nextMap[entry.machineId] = entry.amount;
                    }
                    onBulkUpdateMachineRevenues(dateStr, nextMap);
                    setRevenueImportPreview(null);
                  }}
                  className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors cursor-pointer"
                >
                  적용
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {lockerFeedbackToast && !undoClearToast && (
        <div
          role="status"
          className="fixed bottom-5 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 bg-slate-900 text-white text-xs font-medium rounded-xl shadow-lg whitespace-nowrap"
        >
          {lockerFeedbackToast}
        </div>
      )}
    </div>
  );
};
