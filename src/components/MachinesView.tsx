import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Minus,
  Package,
  PackagePlus,
  Plus,
  RefreshCw,
  RotateCcw,
  Settings,
  X,
} from 'lucide-react';
import type {
  AppState,
  AutoSyncResult,
  MachineConfig,
  MachineSlot,
  MachineType,
  SlotDailyAutoSyncPayload,
} from '../types';
import {
  computeBranchSlotStockMap,
  computeInventorySummaries,
  formatKRW,
  formatMachineLabel,
  formatNumber,
  getAllStores,
  getKnownProductNames,
  getPreviousDateStr,
  getSlotStockFromLogs,
  getTodayStr,
  getWeekdayKo,
  isAuditAdjustmentLog,
  lookupProductUnitPrice,
  MACHINE_SLOT_CAPACITY,
  MACHINE_TYPE_LABELS,
  MACHINE_TYPE_SHORT,
  normalizeProductName,
  parseSupplyTimeSlot,
  resolveSlotHistoryForDate,
  sortSupplyLogsChronologically,
} from '../utils/calculations';
import { ImeTextInput } from './ImeTextInput';
import {
  LockerMinimap,
  type LockerMinimapSlotItem,
  type LockerZoneFilter,
} from './LockerMinimap';

interface MachinesViewProps {
  state: AppState;
  onUpdateMachine: (machineId: number, updater: (m: MachineConfig) => MachineConfig) => void;
  onChangeMachineType: (machineId: number, newType: MachineType) => void;
  onAdjustMachineCount: (delta: number) => void;
  onResetMachineSlots: (machineId: number) => void;
  onSyncSlotDailyEntry: (dateStr: string, payload: SlotDailyAutoSyncPayload) => AutoSyncResult;
  onRecallSlotToWarehouse: (
    dateStr: string,
    machineId: number,
    slotIndex: number,
    recallQty: number
  ) => void;
}

type MachineFilter = 'low' | 'active' | 'all';

interface ReplenishDraft {
  morning?: string;
  afternoon?: string;
  extra?: string;
}

interface LockerSlotDraft {
  productName?: string;
  slotAlias?: string;
}

interface PickingItem {
  key: string;
  productName: string;
  totalNeeded: number;
  warehouseQty: number;
  locations: Array<{
    machineId: number;
    machineLabel: string;
    slotIndex: number;
    deficit: number;
  }>;
}

interface ReplaceModalTarget {
  machineId: number;
  machineLabel: string;
  machineType: MachineType;
  slotIndex: number;
  oldProductName: string;
  oldSlotAlias: string;
  oldQty: number;
  oldParLevel: number;
  warehouseQty: number;
}

interface DaySlotLogTotals {
  initialQty: number;
  supplyQty: number;
  supplyMorning: number;
  supplyAfternoon: number;
  supplyExtra: number;
  supplyUnlabeled: number;
  dispenseQty: number;
  auditNet: number;
}

const EMPTY_DAY_TOTALS: DaySlotLogTotals = {
  initialQty: 0,
  supplyQty: 0,
  supplyMorning: 0,
  supplyAfternoon: 0,
  supplyExtra: 0,
  supplyUnlabeled: 0,
  dispenseQty: 0,
  auditNet: 0,
};

const MACHINE_FRAME_STYLE: Record<
  MachineType,
  {
    wrapper: string;
    headerBg: string;
    badge: string;
    cabinetLabel: string;
    navBtn: string;
  }
> = {
  single: {
    wrapper:
      'bg-gradient-to-b from-sky-50/90 via-white to-sky-50/50 border-2 border-sky-200/90 shadow-sm',
    headerBg: 'bg-gradient-to-r from-sky-100/90 via-sky-50 to-cyan-50/80 border-b border-sky-200/80',
    badge: 'bg-sky-600 text-white shadow-xs',
    cabinetLabel: '1종 크레인',
    navBtn: 'bg-white border-sky-200 text-sky-900 hover:bg-sky-100/70',
  },
  quad: {
    wrapper:
      'bg-gradient-to-b from-emerald-50/75 via-white to-violet-50/60 border-2 border-emerald-200/85 shadow-sm',
    headerBg:
      'bg-gradient-to-r from-emerald-100/80 via-teal-50/70 to-violet-100/80 border-b border-emerald-200/70',
    badge: 'bg-emerald-600 text-white shadow-xs',
    cabinetLabel: '4종 크레인',
    navBtn: 'bg-white border-emerald-200 text-emerald-950 hover:bg-emerald-100/70',
  },
  rotating: {
    wrapper:
      'bg-gradient-to-b from-indigo-50/85 via-white to-sky-50/60 border-2 border-indigo-200/90 shadow-sm',
    headerBg:
      'bg-gradient-to-r from-indigo-100/85 via-sky-50 to-indigo-50/80 border-b border-indigo-200/80',
    badge: 'bg-indigo-600 text-white shadow-xs',
    cabinetLabel: '회전판',
    navBtn: 'bg-white border-indigo-200 text-indigo-950 hover:bg-indigo-100/70',
  },
  locker: {
    wrapper:
      'bg-gradient-to-b from-pink-50/90 via-white to-rose-50/70 border-2 border-pink-200/90 shadow-sm',
    headerBg:
      'bg-gradient-to-r from-pink-100/90 via-rose-50 to-pink-100/80 border-b border-pink-200/80',
    badge: 'bg-blue-700 text-white shadow-xs',
    cabinetLabel: '관물대 · 40칸',
    navBtn: 'bg-white border-pink-200 text-pink-950 hover:bg-pink-100/70',
  },
};

const EMPTY_REPLENISH_FIELDS: Array<{
  key: 'morning' | 'afternoon' | 'extra';
  label: string;
  bgClass: string;
  labelClass: string;
}> = [
  {
    key: 'morning',
    label: '오전',
    bgClass: 'bg-amber-50/65 border-amber-200/80 focus-within:border-amber-400',
    labelClass: 'text-amber-800',
  },
  {
    key: 'afternoon',
    label: '오후',
    bgClass: 'bg-sky-50/65 border-sky-200/80 focus-within:border-sky-400',
    labelClass: 'text-sky-800',
  },
  {
    key: 'extra',
    label: '추가',
    bgClass: 'bg-violet-50/65 border-violet-200/80 focus-within:border-violet-400',
    labelClass: 'text-violet-800',
  },
];

function sanitizeNonNegativeIntInput(raw: string): string {
  if (raw === '') return '';
  const digits = raw.replace(/[^0-9]/g, '');
  if (!digits) return '';
  const normalized = digits.replace(/^0+(?=\d)/, '');
  return normalized;
}

export const MachinesView: React.FC<MachinesViewProps> = ({
  state,
  onUpdateMachine,
  onChangeMachineType,
  onAdjustMachineCount,
  onResetMachineSlots,
  onSyncSlotDailyEntry,
  onRecallSlotToWarehouse,
}) => {
  // Always locked to today's date (no date picker on field replenish tab)
  const todayStr = useMemo(() => getTodayStr(), []);
  const weekdayLabel = useMemo(() => getWeekdayKo(todayStr), [todayStr]);

  const activeBranch = useMemo(() => {
    const allStores = getAllStores(state);
    const activeId = state.activeStoreId || allStores[0]?.id || 'primary';
    return allStores.find((b) => b.id === activeId) ?? allStores[0];
  }, [state]);

  const storeScopeKey = activeBranch?.id || state.activeStoreId || 'primary';

  const branchSlotStockMap = useMemo(
    () => computeBranchSlotStockMap(activeBranch, todayStr),
    [activeBranch, todayStr]
  );

  const knownProducts = useMemo(() => getKnownProductNames(state), [state]);
  const { products: inventoryProducts } = useMemo(
    () => computeInventorySummaries(state),
    [state]
  );

  const warehouseMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const p of inventoryProducts) {
      map.set(normalizeProductName(p.productName).toLowerCase(), p.warehouseQty);
    }
    return map;
  }, [inventoryProducts]);

  const todayLogs = state.dailyRecords[todayStr]?.supplyLogs ?? [];

  // Mirror DailyDetailView's exact intra-day reset-point log aggregation
  const dayLogsBySlotProduct = useMemo(() => {
    const map = new Map<string, DaySlotLogTotals>();
    const activeKeysBySlot = new Map<string, Set<string>>();

    for (const log of sortSupplyLogsChronologically(todayLogs)) {
      const slotPrefix = `${log.machineId}::${log.slotIndex}`;
      if (log.type === 'recall' || log.type === 'return') {
        const existingKeys = activeKeysBySlot.get(slotPrefix);
        if (existingKeys) {
          for (const k of existingKeys) map.delete(k);
          existingKeys.clear();
        }
        continue;
      }
      if (log.type === 'initial' && !isAuditAdjustmentLog(log)) {
        const existingKeys = activeKeysBySlot.get(slotPrefix);
        if (existingKeys) {
          for (const k of existingKeys) map.delete(k);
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

      const prev = map.get(fullKey) ?? { ...EMPTY_DAY_TOTALS };
      const qty = Math.max(0, Math.round(Number(log.quantity) || 0));
      if (isAuditAdjustmentLog(log)) {
        const delta = log.type === 'dispense' ? -qty : qty;
        map.set(fullKey, { ...prev, auditNet: prev.auditNet + delta });
      } else if (log.type === 'initial') {
        map.set(fullKey, { ...prev, initialQty: qty });
      } else if (log.type === 'dispense') {
        map.set(fullKey, { ...prev, dispenseQty: prev.dispenseQty + qty });
      } else if (!log.type || log.type === 'supply') {
        const ts = parseSupplyTimeSlot(log);
        map.set(fullKey, {
          ...prev,
          supplyQty: prev.supplyQty + qty,
          supplyMorning: prev.supplyMorning + (ts === 'morning' ? qty : 0),
          supplyAfternoon: prev.supplyAfternoon + (ts === 'afternoon' ? qty : 0),
          supplyExtra: prev.supplyExtra + (ts === 'extra' ? qty : 0),
          supplyUnlabeled: prev.supplyUnlabeled + (ts === null ? qty : 0),
        });
      }
    }
    return map;
  }, [todayLogs]);

  const getSlotDayTotals = (
    machineId: number,
    slotIndex: number,
    productName: string
  ): DaySlotLogTotals => {
    const cleanKey = normalizeProductName(productName).toLowerCase();
    const placeholderKey = `${machineId}번(${slotIndex}칸) 제품`.toLowerCase();
    const primary = cleanKey
      ? dayLogsBySlotProduct.get(`${machineId}::${slotIndex}::${cleanKey}`)
      : undefined;
    const placeholder = dayLogsBySlotProduct.get(
      `${machineId}::${slotIndex}::${placeholderKey}`
    );
    return primary ?? placeholder ?? EMPTY_DAY_TOTALS;
  };

  // Slots that have any non-zero log recorded today (for settled dot)
  const settledSlotSetToday = useMemo(() => {
    const set = new Set<string>();
    for (const log of todayLogs) {
      if ((Number(log.quantity) || 0) > 0) {
        set.add(`${log.machineId}::${log.slotIndex}`);
      }
    }
    return set;
  }, [todayLogs]);

  // Pre-compute unified per-machine summary & warehouse picking list
  const { machineOverviewMap, pickingList, totalPickingQty, activeCount, lowCount } =
    useMemo(() => {
      const overview = new Map<
        number,
        {
          totalQty: number;
          hasLow: boolean;
          lowSlotCount: number;
          filledSlotCount: number;
        }
      >();
      const pickAgg = new Map<string, PickingItem>();
      let activeCounter = 0;
      let lowCounter = 0;
      let totalNeededSum = 0;

      for (const m of state.machines) {
        let totalQty = 0;
        let lowSlots = 0;
        let filledSlots = 0;

        for (const s of m.slots) {
          const hist = resolveSlotHistoryForDate(
            s,
            m.id,
            activeBranch.dailyRecords,
            todayStr
          );
          const cleanName = normalizeProductName(hist.productName);
          const qty = cleanName
            ? getSlotStockFromLogs(branchSlotStockMap, m.id, s.slotIndex, cleanName)
            : 0;
          const par = Math.max(0, Math.round(Number(hist.parLevel) || 0));

          totalQty += qty;
          if (cleanName || qty > 0) filledSlots += 1;

          if (m.active && cleanName && par > qty) {
            const deficit = par - qty;
            lowSlots += 1;
            totalNeededSum += deficit;

            const key = cleanName.toLowerCase();
            const existing = pickAgg.get(key);
            const loc = {
              machineId: m.id,
              machineLabel: formatMachineLabel(m),
              slotIndex: s.slotIndex,
              deficit,
            };
            if (existing) {
              existing.totalNeeded += deficit;
              existing.locations.push(loc);
            } else {
              pickAgg.set(key, {
                key,
                productName: cleanName,
                totalNeeded: deficit,
                warehouseQty: warehouseMap.get(key) ?? 0,
                locations: [loc],
              });
            }
          }
        }

        const hasLow = m.active && lowSlots > 0;
        if (m.active) activeCounter += 1;
        if (hasLow) lowCounter += 1;

        overview.set(m.id, {
          totalQty,
          hasLow,
          lowSlotCount: lowSlots,
          filledSlotCount: filledSlots,
        });
      }

      const sortedPickList = Array.from(pickAgg.values())
        .map((item) => ({
          ...item,
          locations: item.locations.sort((a, b) =>
            a.machineId !== b.machineId
              ? a.machineId - b.machineId
              : a.slotIndex - b.slotIndex
          ),
        }))
        .sort((a, b) => b.totalNeeded - a.totalNeeded || a.productName.localeCompare(b.productName));

      return {
        machineOverviewMap: overview,
        pickingList: sortedPickList,
        totalPickingQty: totalNeededSum,
        activeCount: activeCounter,
        lowCount: lowCounter,
      };
    }, [state.machines, activeBranch.dailyRecords, branchSlotStockMap, todayStr, warehouseMap]);

  // UI states
  const [filter, setFilter] = useState<MachineFilter>('active');
  const [selectedMachineId, setSelectedMachineId] = useState<number>(
    () => state.machines.find((m) => m.active)?.id ?? state.machines[0]?.id ?? 1
  );
  const [selectedLockerSlotIndex, setSelectedLockerSlotIndex] = useState<number>(1);
  const [lockerZoneFilter, setLockerZoneFilter] = useState<LockerZoneFilter>('all');
  const [pickingOpen, setPickingOpen] = useState<boolean>(false);
  const [pickedCheckedMap, setPickedCheckedMap] = useState<Record<string, boolean>>({});
  const [settingsModalOpen, setSettingsModalOpen] = useState<boolean>(false);
  const [settingsMachineId, setSettingsMachineId] = useState<number>(selectedMachineId);
  const [confirmResetAll, setConfirmResetAll] = useState<boolean>(false);
  const [replaceModal, setReplaceModal] = useState<ReplaceModalTarget | null>(null);
  const [replaceRecallQty, setReplaceRecallQty] = useState<string>('0');
  const [replaceNewName, setReplaceNewName] = useState<string>('');
  const [replaceNewAlias, setReplaceNewAlias] = useState<string>('');
  const [replaceInitQty, setReplaceInitQty] = useState<string>('0');
  const [replaceParQty, setReplaceParQty] = useState<string>('');

  // Responsive viewport state
  const [viewportWidth, setViewportWidth] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1440
  );
  const [mobileSheetOpen, setMobileSheetOpen] = useState<boolean>(false);

  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const isMobile = viewportWidth < 768;
  useEffect(() => {
    if (!isMobile && mobileSheetOpen) {
      setMobileSheetOpen(false);
    }
  }, [isMobile, mobileSheetOpen]);

  // If filter is 'low' and we just fulfilled all machines, gently keep view usable
  const filteredMachines = useMemo(() => {
    return state.machines
      .filter((m) => {
        if (filter === 'low') return machineOverviewMap.get(m.id)?.hasLow ?? false;
        if (filter === 'active') return m.active;
        return true;
      })
      .sort((a, b) => a.id - b.id);
  }, [state.machines, filter, machineOverviewMap]);

  const selectedMachine =
    state.machines.find((m) => m.id === selectedMachineId) ??
    filteredMachines[0] ??
    state.machines[0];

  const prevDateStr = useMemo(() => getPreviousDateStr(todayStr), [todayStr]);
  const selectedMachinePrevRevenue = useMemo(() => {
    if (!selectedMachine) {
      return { revenue: 0, hasRevenue: false };
    }
    const prevRecord = activeBranch?.dailyRecords?.[prevDateStr];
    const rawRev = prevRecord?.machineRevenues?.[selectedMachine.id];
    const hasRevKey =
      prevRecord?.machineRevenues != null &&
      Object.prototype.hasOwnProperty.call(prevRecord.machineRevenues, selectedMachine.id);
    const revNum = Number(rawRev) || 0;
    const hasRevenue = hasRevKey && Number.isFinite(Number(rawRev)) && revNum > 0;
    return {
      revenue: hasRevenue ? Math.round(revNum) : 0,
      hasRevenue,
    };
  }, [activeBranch?.dailyRecords, prevDateStr, selectedMachine]);

  const settingsMachine =
    state.machines.find((m) => m.id === settingsMachineId) ?? selectedMachine;

  // Navigation list for [◀ 이전 기계] / [다음 기계 ▶]
  const navMachines = useMemo(() => {
    if (filteredMachines.length > 0 && filteredMachines.some((m) => m.id === selectedMachine.id)) {
      return filteredMachines;
    }
    const actives = state.machines.filter((m) => m.active).sort((a, b) => a.id - b.id);
    return actives.length > 0 ? actives : [...state.machines].sort((a, b) => a.id - b.id);
  }, [filteredMachines, state.machines, selectedMachine.id]);

  const currentNavIdx = navMachines.findIndex((m) => m.id === selectedMachine.id);
  const prevMachine = currentNavIdx > 0 ? navMachines[currentNavIdx - 1] : null;
  const nextMachine =
    currentNavIdx >= 0 && currentNavIdx < navMachines.length - 1
      ? navMachines[currentNavIdx + 1]
      : null;

  // Debounced replenish draft states (never overwrites active typing; flushes cleanly on blur / switch / unmount)
  const [replenishDrafts, setReplenishDrafts] = useState<Record<string, ReplenishDraft>>({});
  const replenishDraftsRef = useRef<Record<string, ReplenishDraft>>({});
  const timersRef = useRef<Record<string, number>>({});
  const [slotErrors, setSlotErrors] = useState<Record<string, string>>({});

  // Locker inline product/alias draft protection (so zero-qty typing/selection is never wiped)
  const [lockerDrafts, setLockerDrafts] = useState<Record<string, LockerSlotDraft>>({});

  const latestCtxRef = useRef({
    state,
    activeBranch,
    todayStr,
    storeScopeKey,
    dayLogsBySlotProduct,
    onSyncSlotDailyEntry,
  });
  latestCtxRef.current = {
    state,
    activeBranch,
    todayStr,
    storeScopeKey,
    dayLogsBySlotProduct,
    onSyncSlotDailyEntry,
  };

  const getDraftKey = (machineId: number, slotIndex: number) =>
    `${storeScopeKey}::${todayStr}::${machineId}::${slotIndex}`;

  const flushReplenishDraft = (
    machineId: number,
    slotIndex: number,
    override?: Partial<ReplenishDraft>
  ) => {
    const ctx = latestCtxRef.current;
    const key = `${ctx.storeScopeKey}::${ctx.todayStr}::${machineId}::${slotIndex}`;
    if (timersRef.current[key] !== undefined) {
      window.clearTimeout(timersRef.current[key]);
      delete timersRef.current[key];
    }

    const pending = replenishDraftsRef.current[key];
    const hasPending = Boolean(pending && Object.keys(pending).length > 0);
    const hasOverride = Boolean(override && Object.keys(override).length > 0);
    if (!hasPending && !hasOverride) return;

    const merged: ReplenishDraft = { ...(pending ?? {}), ...(override ?? {}) };
    delete replenishDraftsRef.current[key];

    const machine = ctx.state.machines.find((m) => m.id === machineId);
    const slot = machine?.slots.find((s) => s.slotIndex === slotIndex);
    if (!machine || !slot) {
      setReplenishDrafts((prev) => {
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
      ctx.activeBranch.dailyRecords,
      ctx.todayStr
    );
    const cleanName = normalizeProductName(dateHistory.productName);
    if (!cleanName) {
      setSlotErrors((prev) => ({
        ...prev,
        [key]: '먼저 [새 제품 교체]로 제품을 등록해주세요.',
      }));
      setReplenishDrafts((prev) => {
        if (!(key in prev)) return prev;
        const next = { ...prev };
        delete next[key];
        return next;
      });
      return;
    }

    const cleanKey = cleanName.toLowerCase();
    const placeholderKey = `${machineId}번(${slotIndex}칸) 제품`.toLowerCase();
    const saved =
      ctx.dayLogsBySlotProduct.get(`${machineId}::${slotIndex}::${cleanKey}`) ??
      ctx.dayLogsBySlotProduct.get(`${machineId}::${slotIndex}::${placeholderKey}`) ??
      EMPTY_DAY_TOTALS;

    const nextMorning =
      merged.morning !== undefined
        ? Math.max(0, Math.round(Number(merged.morning) || 0))
        : saved.supplyMorning + saved.supplyUnlabeled;
    const nextAfternoon =
      merged.afternoon !== undefined
        ? Math.max(0, Math.round(Number(merged.afternoon) || 0))
        : saved.supplyAfternoon;
    const nextExtra =
      merged.extra !== undefined
        ? Math.max(0, Math.round(Number(merged.extra) || 0))
        : saved.supplyExtra;

    const autoPrice = lookupProductUnitPrice(cleanName, ctx.state);
    const unitPrice = autoPrice !== null ? autoPrice : dateHistory.unitPrice || 0;

    // Strictly send ONLY supplyBreakdown + replenishQty so morning count / dispense / parLevel are NEVER touched
    const result = ctx.onSyncSlotDailyEntry(ctx.todayStr, {
      machineId,
      slotIndex,
      productName: cleanName,
      unitPrice,
      supplyBreakdown: {
        morning: nextMorning,
        afternoon: nextAfternoon,
        extra: nextExtra,
      },
      replenishQty: nextMorning + nextAfternoon + nextExtra,
    });

    if (!result.ok) {
      setSlotErrors((prev) => ({ ...prev, [key]: result.error || '보충 저장에 실패했습니다.' }));
    } else {
      setSlotErrors((prev) => {
        if (!(key in prev)) return prev;
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }

    setReplenishDrafts((prev) => {
      if (!(key in prev)) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  const flushAllPendingDrafts = () => {
    const keys = Object.keys(replenishDraftsRef.current);
    for (const k of keys) {
      const parts = k.split('::');
      const mId = Number(parts[2]);
      const sIdx = Number(parts[3]);
      if (Number.isFinite(mId) && Number.isFinite(sIdx)) {
        flushReplenishDraft(mId, sIdx);
      }
    }
  };

  useEffect(() => {
    return () => {
      flushAllPendingDrafts();
      for (const timerId of Object.values(timersRef.current)) {
        window.clearTimeout(timerId);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const scheduleReplenishChange = (
    machineId: number,
    slotIndex: number,
    field: keyof ReplenishDraft,
    rawVal: string,
    immediate = false
  ) => {
    const cleaned = sanitizeNonNegativeIntInput(rawVal);
    const key = getDraftKey(machineId, slotIndex);
    const nextDraft: ReplenishDraft = {
      ...(replenishDraftsRef.current[key] ?? {}),
      [field]: cleaned,
    };
    replenishDraftsRef.current[key] = nextDraft;
    setReplenishDrafts((prev) => ({ ...prev, [key]: nextDraft }));

    if (timersRef.current[key] !== undefined) {
      window.clearTimeout(timersRef.current[key]);
      delete timersRef.current[key];
    }

    if (immediate) {
      flushReplenishDraft(machineId, slotIndex, nextDraft);
    } else {
      timersRef.current[key] = window.setTimeout(() => {
        flushReplenishDraft(machineId, slotIndex);
      }, 500);
    }
  };

  const handleSelectMachine = (machineId: number, openMobileSheet = false) => {
    flushAllPendingDrafts();
    setSelectedMachineId(machineId);
    setConfirmResetAll(false);
    const target = state.machines.find((m) => m.id === machineId);
    if (target?.type === 'locker') {
      setSelectedLockerSlotIndex((prev) => (prev >= 1 && prev <= 40 ? prev : 1));
    }
    if (openMobileSheet && isMobile) {
      setMobileSheetOpen(true);
    }
  };

  const handleJumpToPickingLocation = (machineId: number, slotIndex: number) => {
    flushAllPendingDrafts();
    setSelectedMachineId(machineId);
    const target = state.machines.find((m) => m.id === machineId);
    if (target?.type === 'locker') {
      setSelectedLockerSlotIndex(slotIndex);
      setLockerZoneFilter('all');
    }
    if (isMobile) {
      setMobileSheetOpen(true);
    }
    setPickingOpen(false);
  };

  const openReplaceModal = (machine: MachineConfig, slot: MachineSlot) => {
    flushReplenishDraft(machine.id, slot.slotIndex);
    const hist = resolveSlotHistoryForDate(
      slot,
      machine.id,
      activeBranch.dailyRecords,
      todayStr
    );
    const oldName = normalizeProductName(hist.productName);
    const oldQty = oldName
      ? getSlotStockFromLogs(branchSlotStockMap, machine.id, slot.slotIndex, oldName)
      : 0;
    const oldKey = oldName.toLowerCase();
    const whQty = oldKey ? warehouseMap.get(oldKey) ?? 0 : 0;

    setReplaceModal({
      machineId: machine.id,
      machineLabel: formatMachineLabel(machine),
      machineType: machine.type,
      slotIndex: slot.slotIndex,
      oldProductName: oldName,
      oldSlotAlias: (hist.slotAlias || '').trim(),
      oldQty,
      oldParLevel: Math.max(0, Math.round(Number(hist.parLevel) || 0)),
      warehouseQty: whQty,
    });
    setReplaceRecallQty(String(oldQty));
    setReplaceNewName('');
    setReplaceNewAlias('');
    setReplaceInitQty(machine.type === 'locker' ? '1' : '0');
    setReplaceParQty(machine.type === 'locker' ? '1' : '');
  };

  const handleConfirmReplace = (e: React.FormEvent) => {
    e.preventDefault();
    if (!replaceModal) return;

    const cleanNewName = normalizeProductName(replaceNewName);
    const recallNum = Math.max(0, Math.round(Number(replaceRecallQty) || 0));
    const initNum = Math.max(0, Math.round(Number(replaceInitQty) || 0));
    const parTrimmed = replaceParQty.trim();
    const hasExplicitPar = parTrimmed !== '';
    const parNum = hasExplicitPar ? Math.max(0, Math.round(Number(parTrimmed) || 0)) : undefined;

    const hasOld = Boolean(replaceModal.oldProductName || replaceModal.oldQty > 0);
    if (hasOld) {
      onRecallSlotToWarehouse(
        todayStr,
        replaceModal.machineId,
        replaceModal.slotIndex,
        recallNum
      );
    }

    if (cleanNewName && initNum > 0) {
      const autoPrice = lookupProductUnitPrice(cleanNewName, state) ?? 0;
      const cleanAlias = replaceNewAlias.trim().slice(0, 60);
      onSyncSlotDailyEntry(todayStr, {
        machineId: replaceModal.machineId,
        slotIndex: replaceModal.slotIndex,
        productName: cleanNewName,
        unitPrice: autoPrice,
        initialQty: initNum,
        ...(replaceModal.machineType === 'locker' && cleanAlias ? { slotAlias: cleanAlias } : {}),
        ...(parNum !== undefined ? { parLevel: parNum } : {}),
      });
    }

    // Clear any local draft for that locker slot
    const lKey = getDraftKey(replaceModal.machineId, replaceModal.slotIndex);
    setLockerDrafts((prev) => {
      if (!(lKey in prev)) return prev;
      const next = { ...prev };
      delete next[lKey];
      return next;
    });

    setReplaceModal(null);
  };

  const handleStepMachineCount = (delta: number) => {
    const nextLen = state.machines.length + delta;
    if (nextLen < 1 || nextLen > 100) return;
    if (delta < 0) {
      if (selectedMachineId > nextLen) setSelectedMachineId(nextLen);
      if (settingsMachineId > nextLen) setSettingsMachineId(nextLen);
    }
    onAdjustMachineCount(delta);
  };

  // Locker minimap metadata
  const lockerSlotsMeta = useMemo<LockerMinimapSlotItem[]>(() => {
    if (selectedMachine.type !== 'locker') return [];
    return selectedMachine.slots
      .slice()
      .sort((a, b) => a.slotIndex - b.slotIndex)
      .map((s) => {
        const hist = resolveSlotHistoryForDate(
          s,
          selectedMachine.id,
          activeBranch.dailyRecords,
          todayStr
        );
        const cleanName = normalizeProductName(hist.productName);
        const qty = cleanName
          ? getSlotStockFromLogs(branchSlotStockMap, selectedMachine.id, s.slotIndex, cleanName)
          : 0;
        return {
          slotIndex: s.slotIndex,
          productName: cleanName,
          slotAlias: (hist.slotAlias || '').trim() || undefined,
          qty,
          isSettledToday: settledSlotSetToday.has(`${selectedMachine.id}::${s.slotIndex}`),
        };
      });
  }, [
    selectedMachine,
    activeBranch.dailyRecords,
    branchSlotStockMap,
    todayStr,
    settledSlotSetToday,
  ]);

  const frameStyle = MACHINE_FRAME_STYLE[selectedMachine.type];
  const selectedOverview = machineOverviewMap.get(selectedMachine.id);
  const checkedCount = useMemo(
    () => pickingList.filter((item) => Boolean(pickedCheckedMap[item.key])).length,
    [pickingList, pickedCheckedMap]
  );

  // Render a single 1종 / 회전판 / 4종 slot card (lightweight replenish-only!)
  const renderReplenishSlotCard = (slot: MachineSlot, isSingleLike: boolean) => {
    const hist = resolveSlotHistoryForDate(
      slot,
      selectedMachine.id,
      activeBranch.dailyRecords,
      todayStr
    );
    const cleanName = normalizeProductName(hist.productName);
    const parLevel = Math.max(0, Math.round(Number(hist.parLevel) || 0));
    const currentQty = cleanName
      ? getSlotStockFromLogs(branchSlotStockMap, selectedMachine.id, slot.slotIndex, cleanName)
      : 0;
    const warehouseQty = cleanName ? warehouseMap.get(cleanName.toLowerCase()) ?? 0 : 0;
    const dayTotals = getSlotDayTotals(selectedMachine.id, slot.slotIndex, cleanName);

    const key = getDraftKey(selectedMachine.id, slot.slotIndex);
    const draft = replenishDrafts[key];
    const morningStr =
      draft?.morning !== undefined
        ? draft.morning
        : String(dayTotals.supplyMorning + dayTotals.supplyUnlabeled);
    const afternoonStr =
      draft?.afternoon !== undefined ? draft.afternoon : String(dayTotals.supplyAfternoon);
    const extraStr =
      draft?.extra !== undefined ? draft.extra : String(dayTotals.supplyExtra);

    const morningNum = Math.max(0, Math.round(Number(morningStr) || 0));
    const afternoonNum = Math.max(0, Math.round(Number(afternoonStr) || 0));
    const extraNum = Math.max(0, Math.round(Number(extraStr) || 0));
    const totalSupplyToday = morningNum + afternoonNum + extraNum;

    // Live projected stock when draft differs from saved logs
    const savedSupplySum =
      dayTotals.supplyMorning +
      dayTotals.supplyUnlabeled +
      dayTotals.supplyAfternoon +
      dayTotals.supplyExtra;
    const liveCurrentQty = Math.max(0, currentQty + (totalSupplyToday - savedSupplySum));
    const isEmpty = !cleanName;
    const isLow = Boolean(cleanName && parLevel > liveCurrentQty);
    const isSettledToday = settledSlotSetToday.has(`${selectedMachine.id}::${slot.slotIndex}`);
    const slotError = slotErrors[key];

    const deficitForMorning = Math.max(
      0,
      parLevel - Math.max(0, liveCurrentQty - morningNum)
    );
    const canMatchPar = Boolean(cleanName && parLevel > liveCurrentQty && deficitForMorning > 0);

    const cardSurface = isEmpty
      ? 'bg-slate-50/80 border-2 border-dashed border-slate-300/90'
      : isLow
        ? 'bg-gradient-to-b from-amber-50/75 via-white to-orange-50/45 border-2 border-amber-300 shadow-xs'
        : 'bg-gradient-to-b from-emerald-50/55 via-white to-white border-2 border-emerald-200/85 shadow-xs';

    return (
      <div
        key={slot.slotIndex}
        className={`rounded-2xl p-4 flex flex-col justify-between gap-3.5 transition-colors ${cardSurface}`}
      >
        {/* Top Row: Slot badge + Product name + Status */}
        <div className="space-y-2">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 flex items-center gap-2">
              {!isSingleLike && (
                <span className="inline-flex items-center justify-center w-6 h-6 rounded-lg bg-slate-900 text-white text-xs font-bold font-mono-num shrink-0">
                  {slot.slotIndex}
                </span>
              )}
              <div className="min-w-0">
                <p
                  className={`font-bold truncate ${
                    isSingleLike ? 'text-lg' : 'text-sm sm:text-base'
                  } ${isEmpty ? 'text-slate-400' : 'text-slate-900'}`}
                >
                  {cleanName || '빈 칸 (미등록)'}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {isLow && (
                <span className="px-2 py-0.5 text-[11px] font-bold rounded-md bg-amber-100 text-amber-800 border border-amber-300 whitespace-nowrap">
                  보충필요
                </span>
              )}
              {isSettledToday && (
                <span
                  title="오늘 기록 있음"
                  aria-label="오늘 기록 있음"
                  className="w-5 h-5 rounded-full bg-emerald-500 text-white inline-flex items-center justify-center"
                >
                  <Check className="w-3 h-3 stroke-[3]" />
                </span>
              )}
            </div>
          </div>

          {/* Hero Stock / Par Readout + Warehouse Stock */}
          <div className="flex flex-wrap items-end justify-between gap-2 rounded-xl bg-white/90 border border-slate-200/80 px-3.5 py-2.5">
            <div>
              <span className="block text-[10px] font-semibold text-slate-500">
                현재고 / 세팅갯수
              </span>
              <div className="flex items-baseline gap-1 font-mono-num leading-tight mt-0.5">
                <span
                  className={`font-extrabold tracking-tight ${
                    isSingleLike ? 'text-3xl' : 'text-2xl'
                  } ${
                    isEmpty
                      ? 'text-slate-300'
                      : isLow
                        ? 'text-amber-700'
                        : 'text-emerald-700'
                  }`}
                >
                  {formatNumber(liveCurrentQty)}
                </span>
                <span className="text-sm font-semibold text-slate-400">/</span>
                <span className="text-lg font-bold text-slate-700">
                  {formatNumber(parLevel)}
                </span>
                <span className="text-xs font-medium text-slate-500">개</span>
              </div>
            </div>

            {!isEmpty && (
              <div
                className={`px-2.5 py-1.5 rounded-lg border text-right ${
                  warehouseQty <= 0
                    ? 'bg-rose-50 border-rose-200 text-rose-700'
                    : warehouseQty < Math.max(0, parLevel - liveCurrentQty)
                      ? 'bg-amber-50 border-amber-200 text-amber-800'
                      : 'bg-slate-50 border-slate-200 text-slate-700'
                }`}
              >
                <span className="block text-[10px] font-medium opacity-80">창고 보관재고</span>
                <span className="text-sm font-bold font-mono-num">
                  {formatNumber(warehouseQty)}개
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Replenish 3-slot inputs (오전 / 오후 / 추가) + Quick Actions */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold text-slate-700">
              오늘 보충 수량 <span className="font-mono-num text-blue-700">(합 {totalSupplyToday}개)</span>
            </span>
            <button
              type="button"
              disabled={!canMatchPar}
              onClick={() =>
                scheduleReplenishChange(
                  selectedMachine.id,
                  slot.slotIndex,
                  'morning',
                  String(deficitForMorning),
                  true
                )
              }
              className="px-2.5 py-1 text-[11px] font-bold text-amber-900 bg-amber-100 hover:bg-amber-200/80 border border-amber-300 rounded-lg transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap"
            >
              세팅맞춤{canMatchPar ? ` (+${Math.max(0, parLevel - liveCurrentQty)})` : ''}
            </button>
          </div>

          <div className="grid grid-cols-3 gap-2">
            {EMPTY_REPLENISH_FIELDS.map(({ key: fieldKey, label, bgClass, labelClass }) => {
              const valStr =
                fieldKey === 'morning'
                  ? morningStr
                  : fieldKey === 'afternoon'
                    ? afternoonStr
                    : extraStr;
              return (
                <label
                  key={fieldKey}
                  className={`flex flex-col rounded-xl border px-2 py-1.5 transition-colors ${bgClass} ${
                    isEmpty ? 'opacity-55' : ''
                  }`}
                >
                  <span className={`text-[10px] font-bold text-center ${labelClass}`}>
                    {label}
                  </span>
                  <input
                    type="number"
                    inputMode="numeric"
                    min={0}
                    disabled={isEmpty}
                    value={valStr}
                    onFocus={(e) => e.currentTarget.select()}
                    onChange={(e) =>
                      scheduleReplenishChange(
                        selectedMachine.id,
                        slot.slotIndex,
                        fieldKey,
                        e.target.value
                      )
                    }
                    onBlur={() => flushReplenishDraft(selectedMachine.id, slot.slotIndex)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        e.currentTarget.blur();
                      }
                    }}
                    aria-label={`${slot.slotIndex}번 칸 ${label} 보충 수량`}
                    className="mt-0.5 w-full bg-transparent text-center text-base font-extrabold font-mono-num text-slate-900 focus:outline-none disabled:cursor-not-allowed"
                  />
                </label>
              );
            })}
          </div>

          {slotError && (
            <p className="text-[11px] font-medium text-rose-600">{slotError}</p>
          )}
          {!isEmpty && warehouseQty < 0 && (
            <p className="text-[11px] font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
              창고 재고 부족 ({formatNumber(warehouseQty)}개) · 사입/재고관리에서 보정 필요
            </p>
          )}

          <button
            type="button"
            onClick={() => openReplaceModal(selectedMachine, slot)}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-xl transition-colors cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5 shrink-0" />
            <span>{isEmpty ? '새 제품 세팅' : '새 제품 교체'}</span>
          </button>
        </div>
      </div>
    );
  };

  // Render the 40-slot locker selected 1-slot settlement panel
  const renderLockerDetailPanel = () => {
    const slot =
      selectedMachine.slots.find((s) => s.slotIndex === selectedLockerSlotIndex) ??
      selectedMachine.slots[0];
    if (!slot) return null;

    const hist = resolveSlotHistoryForDate(
      slot,
      selectedMachine.id,
      activeBranch.dailyRecords,
      todayStr
    );
    const lKey = getDraftKey(selectedMachine.id, slot.slotIndex);
    const lDraft = lockerDrafts[lKey];
    const savedName = normalizeProductName(hist.productName);
    const savedAlias = (hist.slotAlias || '').trim();
    const displayName = lDraft?.productName !== undefined ? lDraft.productName : savedName;
    const displayAlias = lDraft?.slotAlias !== undefined ? lDraft.slotAlias : savedAlias;
    const cleanName = normalizeProductName(displayName);
    const currentQty = savedName
      ? getSlotStockFromLogs(branchSlotStockMap, selectedMachine.id, slot.slotIndex, savedName)
      : 0;
    const warehouseQty = cleanName ? warehouseMap.get(cleanName.toLowerCase()) ?? 0 : 0;
    const hasProductOrStock = Boolean(savedName || currentQty > 0);
    const canDispenseOne = Boolean(savedName && currentQty >= 1);
    const canDispenseAndReplenish = Boolean(savedName && currentQty >= 1);
    const canFillToOne = Boolean((savedName || cleanName) && currentQty < 1);

    const applyLockerQuickAction = (patch: {
      currentQty?: number;
      dispenseQty?: number;
      replenishQty?: number;
      initialQty?: number;
    }) => {
      const targetName = savedName || cleanName;
      if (!targetName) return;
      const autoPrice = lookupProductUnitPrice(targetName, state);
      const unitPrice = autoPrice !== null ? autoPrice : hist.unitPrice || 0;
      const result = onSyncSlotDailyEntry(todayStr, {
        machineId: selectedMachine.id,
        slotIndex: slot.slotIndex,
        productName: targetName,
        unitPrice,
        ...(patch.initialQty !== undefined ? { initialQty: patch.initialQty } : {}),
        ...(patch.currentQty !== undefined ? { currentQty: patch.currentQty } : {}),
        ...(patch.dispenseQty !== undefined ? { dispenseQty: patch.dispenseQty } : {}),
        ...(patch.replenishQty !== undefined ? { replenishQty: patch.replenishQty } : {}),
        ...(!savedName && patch.initialQty !== undefined ? { parLevel: 1 } : {}),
        ...(!savedName && displayAlias.trim() ? { slotAlias: displayAlias.trim().slice(0, 60) } : {}),
      });
      if (!result.ok) {
        setSlotErrors((prev) => ({ ...prev, [lKey]: result.error || '처리에 실패했습니다.' }));
      } else {
        setSlotErrors((prev) => {
          if (!(lKey in prev)) return prev;
          const next = { ...prev };
          delete next[lKey];
          return next;
        });
        if (!savedName && patch.initialQty !== undefined) {
          setLockerDrafts((prev) => {
            if (!(lKey in prev)) return prev;
            const next = { ...prev };
            delete next[lKey];
            return next;
          });
        }
      }
    };

    const commitLockerAlias = (nextAlias: string) => {
      setLockerDrafts((prev) => ({
        ...prev,
        [lKey]: { ...(prev[lKey] ?? {}), slotAlias: nextAlias },
      }));
      if (!savedName) return;
      const autoPrice = lookupProductUnitPrice(savedName, state);
      onSyncSlotDailyEntry(todayStr, {
        machineId: selectedMachine.id,
        slotIndex: slot.slotIndex,
        productName: savedName,
        unitPrice: autoPrice !== null ? autoPrice : hist.unitPrice || 0,
        slotAlias: nextAlias.trim().slice(0, 60),
      });
    };

    return (
      <div className="space-y-4">
        <LockerMinimap
          slots={lockerSlotsMeta}
          selectedSlotIndex={slot.slotIndex}
          zoneFilter={lockerZoneFilter}
          onZoneFilterChange={setLockerZoneFilter}
          onSelectSlot={(idx) => setSelectedLockerSlotIndex(idx)}
        />

        {/* Selected 1-slot compact card */}
        <div className="rounded-2xl border-2 border-pink-200 bg-white p-4 space-y-3.5 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span className="inline-flex items-center justify-center px-2.5 py-1 rounded-lg bg-pink-500 text-white text-xs font-bold font-mono-num shrink-0">
                {slot.slotIndex}번 칸
              </span>
              <span className="text-sm font-bold text-slate-900 truncate">
                {displayAlias || savedName || '비어 있음'}
              </span>
            </div>

            <div className="flex items-center gap-2 text-xs font-mono-num">
              <span
                className={`px-2 py-0.5 rounded-md font-bold border ${
                  currentQty > 0
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                    : 'bg-slate-100 border-slate-200 text-slate-500'
                }`}
              >
                현재 {currentQty} / 1개
              </span>
              {cleanName && (
                <span className="px-2 py-0.5 rounded-md bg-slate-50 border border-slate-200 text-slate-700 font-semibold">
                  창고 {formatNumber(warehouseQty)}개
                </span>
              )}
            </div>
          </div>

          {/* Locker product name & alias (for display / switching) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[10px] font-semibold text-slate-500 mb-1">
                제품명 {savedName ? '(교체는 하단 버튼 이용)' : '(새 제품 등록은 하단 버튼)'}
              </label>
              <ImeTextInput
                value={displayName}
                suggestions={knownProducts}
                onChangeValue={(nextVal) =>
                  setLockerDrafts((prev) => ({
                    ...prev,
                    [lKey]: { ...(prev[lKey] ?? {}), productName: nextVal },
                  }))
                }
                onSelectSuggestion={(picked) => {
                  setLockerDrafts((prev) => ({
                    ...prev,
                    [lKey]: { ...(prev[lKey] ?? {}), productName: picked },
                  }));
                }}
                placeholder="제품명 검색..."
                ariaLabel={`${slot.slotIndex}번 칸 제품명`}
                className="w-full px-2.5 py-1.5 text-xs font-medium text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
            <div>
              <label className="block text-[10px] font-semibold text-slate-500 mb-1">
                칸 별칭 (선택 · 미니맵 표시용)
              </label>
              <ImeTextInput
                value={displayAlias}
                onChangeValue={(nextAlias) =>
                  setLockerDrafts((prev) => ({
                    ...prev,
                    [lKey]: { ...(prev[lKey] ?? {}), slotAlias: nextAlias },
                  }))
                }
                onBlurCommit={commitLockerAlias}
                placeholder="예: 산리오 파우치"
                ariaLabel={`${slot.slotIndex}번 칸 별칭`}
                className="w-full px-2.5 py-1.5 text-xs font-medium text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          </div>

          {/* 4 One-Click Quick Action Buttons (identical to DailyDetailView) */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <button
              type="button"
              disabled={!canDispenseOne}
              onClick={() =>
                applyLockerQuickAction({
                  currentQty: 0,
                  dispenseQty: 1,
                  replenishQty: 0,
                })
              }
              className="px-2.5 py-2.5 rounded-xl text-xs font-bold leading-tight text-center text-rose-800 bg-rose-50 hover:bg-rose-100 border border-rose-200 transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              배출
              <span className="block text-[10px] font-medium text-rose-600 mt-0.5">
                (1개 빠짐)
              </span>
            </button>

            <button
              type="button"
              disabled={!canDispenseAndReplenish}
              onClick={() =>
                applyLockerQuickAction({
                  currentQty: 0,
                  dispenseQty: 1,
                  replenishQty: 1,
                })
              }
              className="px-2.5 py-2.5 rounded-xl text-xs font-bold leading-tight text-center text-blue-800 bg-blue-50 hover:bg-blue-100 border border-blue-200 transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              배출 후
              <span className="block text-[10px] font-medium text-blue-600 mt-0.5">
                동일제품 보충
              </span>
            </button>

            <button
              type="button"
              disabled={!canFillToOne}
              onClick={() =>
                applyLockerQuickAction(
                  !savedName
                    ? { initialQty: 1 }
                    : { replenishQty: Math.max(0, 1 - currentQty) }
                )
              }
              className="px-2.5 py-2.5 rounded-xl text-xs font-bold leading-tight text-center text-amber-900 bg-amber-50 hover:bg-amber-100 border border-amber-200 transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              세팅(1개)
              <span className="block text-[10px] font-medium text-amber-700 mt-0.5">
                맞추기
              </span>
            </button>

            <button
              type="button"
              onClick={() => openReplaceModal(selectedMachine, slot)}
              className="px-2.5 py-2.5 rounded-xl text-xs font-bold leading-tight text-center text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 transition-colors cursor-pointer"
            >
              <span className="inline-flex items-center justify-center gap-1">
                <PackagePlus className="w-3.5 h-3.5 shrink-0" />
                <span>{hasProductOrStock ? '새 제품 교체' : '새 제품 세팅'}</span>
              </span>
              <span className="block text-[10px] font-medium text-teal-600 mt-0.5">
                {currentQty > 0 ? '회수 후 교체' : '초기 투입'}
              </span>
            </button>
          </div>

          {slotErrors[lKey] && (
            <p className="text-[11px] font-medium text-rose-600">{slotErrors[lKey]}</p>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {/* Lightweight Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
            현장 보충 · 기계
          </h1>
          <p className="mt-0.5 text-xs text-slate-500 font-mono-num">
            오늘 · {todayStr} ({weekdayLabel}) · 일일 상세 정산과 실시간 연동
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setPickingOpen((prev) => !prev)}
            aria-expanded={pickingOpen}
            className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-bold rounded-xl border transition-colors cursor-pointer whitespace-nowrap ${
              pickingOpen
                ? 'bg-amber-500 text-white border-amber-500 shadow-xs'
                : pickingList.length > 0
                  ? 'bg-amber-50 text-amber-900 border-amber-300 hover:bg-amber-100'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
          >
            <Package className="w-4 h-4 shrink-0" />
            <span>보충 피킹 리스트</span>
            <span
              className={`px-1.5 py-0.5 rounded-md text-[11px] font-mono-num ${
                pickingOpen
                  ? 'bg-white/25 text-white'
                  : pickingList.length > 0
                    ? 'bg-amber-200/80 text-amber-950'
                    : 'bg-slate-100 text-slate-600'
              }`}
            >
              {pickingList.length > 0
                ? `${pickingList.length}종 · ${formatNumber(totalPickingQty)}개`
                : '0개'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              setSettingsMachineId(selectedMachine.id);
              setConfirmResetAll(false);
              setSettingsModalOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-200 rounded-xl transition-colors cursor-pointer whitespace-nowrap"
          >
            <Settings className="w-4 h-4 shrink-0 text-slate-500" />
            <span>기계 설정</span>
          </button>
        </div>
      </div>

      {/* Collapsible Warehouse Picking List */}
      {pickingOpen && (
        <section className="bg-white border-2 border-amber-200 rounded-2xl overflow-hidden shadow-xs">
          <div className="px-4 py-3 bg-amber-50/90 border-b border-amber-200/80 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-amber-950">
                창고 보충 피킹 리스트
              </h2>
              <p className="text-[11px] text-amber-800/85 mt-0.5">
                사용 중인 모든 기계 중 <span className="font-semibold">세팅갯수 &gt; 현재 잔여수량</span>인 품목을 제품별로 자동 합산했습니다.
              </p>
            </div>
            <div className="flex items-center gap-2">
              {checkedCount > 0 && (
                <button
                  type="button"
                  onClick={() => setPickedCheckedMap({})}
                  className="px-2.5 py-1 text-[11px] font-semibold text-amber-900 bg-white hover:bg-amber-100 border border-amber-300 rounded-lg cursor-pointer"
                >
                  체크 초기화 ({checkedCount})
                </button>
              )}
              <button
                type="button"
                onClick={() => setPickingOpen(false)}
                aria-label="피킹 리스트 닫기"
                className="p-1.5 text-amber-800 hover:bg-amber-100 rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {pickingList.length === 0 ? (
            <div className="px-4 py-8 text-center text-xs text-slate-500">
              현재 보충이 필요한 품목이 없습니다. 모든 사용 중 기계가 세팅갯수를 충족하고 있습니다.
            </div>
          ) : (
            <ul className="divide-y divide-slate-100 max-h-80 overflow-y-auto clean-scroll">
              {pickingList.map((item) => {
                const isChecked = Boolean(pickedCheckedMap[item.key]);
                const shortInWarehouse = item.warehouseQty < item.totalNeeded;

                return (
                  <li
                    key={item.key}
                    className={`px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 transition-colors ${
                      isChecked ? 'bg-slate-50/90 opacity-60' : 'hover:bg-amber-50/30'
                    }`}
                  >
                    <label className="flex items-start gap-2.5 cursor-pointer flex-1 min-w-0">
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={() =>
                          setPickedCheckedMap((prev) => ({
                            ...prev,
                            [item.key]: !prev[item.key],
                          }))
                        }
                        className="mt-0.5 w-4 h-4 rounded border-slate-300 text-amber-600 focus:ring-amber-500 cursor-pointer shrink-0"
                      />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span
                            className={`text-sm font-bold text-slate-900 ${
                              isChecked ? 'line-through text-slate-500' : ''
                            }`}
                          >
                            {item.productName}
                          </span>
                          <span className="text-xs font-extrabold text-amber-700 font-mono-num">
                            총 {formatNumber(item.totalNeeded)}개 필요
                          </span>
                          <span
                            className={`text-[11px] font-mono-num font-semibold ${
                              shortInWarehouse ? 'text-rose-600' : 'text-slate-500'
                            }`}
                          >
                            (창고 {formatNumber(item.warehouseQty)}개
                            {shortInWarehouse ? ' · 부족' : ''})
                          </span>
                        </div>
                      </div>
                    </label>

                    <div className="flex flex-wrap items-center gap-1.5 pl-6 sm:pl-0 shrink-0">
                      {item.locations.map((loc) => (
                        <button
                          key={`${loc.machineId}-${loc.slotIndex}`}
                          type="button"
                          onClick={() => handleJumpToPickingLocation(loc.machineId, loc.slotIndex)}
                          className="px-2 py-0.5 text-[11px] font-mono-num font-semibold text-slate-700 bg-slate-100 hover:bg-blue-100 hover:text-blue-800 border border-slate-200 rounded-md transition-colors cursor-pointer whitespace-nowrap"
                        >
                          [{loc.machineId}-{loc.slotIndex}칸: {formatNumber(loc.deficit)}개]
                        </button>
                      ))}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      {/* Main Split Layout: Mobile 1-col / Tablet Landscape 35:65 / PC 4:8 */}
      <div
        className={`grid gap-4 items-start ${
          isMobile
            ? 'grid-cols-1'
            : 'grid-cols-[minmax(0,35%)_minmax(0,65%)] xl:grid-cols-12'
        }`}
      >
        {/* Left: Lightweight Machine Filter + Cards */}
        <aside className="xl:col-span-4 space-y-3">
          <div className="grid grid-cols-3 gap-1 p-1 bg-slate-200/75 rounded-xl">
            {(
              [
                {
                  id: 'active' as const,
                  label: `사용 중 (${activeCount})`,
                  activeClass: 'bg-white text-slate-900 shadow-xs font-bold',
                  idleClass: 'text-slate-600 hover:text-slate-900',
                },
                {
                  id: 'low' as const,
                  label: `보충 필요 (${lowCount})`,
                  activeClass: 'bg-amber-500 text-white shadow-xs font-bold',
                  idleClass:
                    lowCount > 0
                      ? 'text-amber-900 font-semibold hover:bg-white/60'
                      : 'text-slate-600 hover:text-slate-900',
                },
                {
                  id: 'all' as const,
                  label: `전체 (${state.machines.length})`,
                  activeClass: 'bg-white text-slate-900 shadow-xs font-bold',
                  idleClass: 'text-slate-600 hover:text-slate-900',
                },
              ]
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`py-2 px-2 text-xs rounded-lg transition-colors cursor-pointer whitespace-nowrap truncate ${
                  filter === tab.id ? tab.activeClass : tab.idleClass
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {filteredMachines.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-6 text-center space-y-2">
              <p className="text-xs font-semibold text-slate-700">
                {filter === 'low'
                  ? '현재 보충이 필요한 기계가 없습니다.'
                  : '표시할 기계가 없습니다.'}
              </p>
              {filter === 'low' && (
                <button
                  type="button"
                  onClick={() => setFilter('active')}
                  className="px-3 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-lg cursor-pointer"
                >
                  사용 중 전체 보기
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-2 max-h-[calc(100vh-230px)] overflow-y-auto clean-scroll pr-0.5">
              {filteredMachines.map((m) => {
                const isSelected = m.id === selectedMachine.id && !isMobile;
                const ov = machineOverviewMap.get(m.id) ?? {
                  totalQty: 0,
                  hasLow: false,
                  lowSlotCount: 0,
                  filledSlotCount: 0,
                };

                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => handleSelectMachine(m.id, true)}
                    className={`w-full text-left px-3.5 py-3 rounded-xl border transition-colors cursor-pointer flex items-center justify-between gap-2 ${
                      isSelected
                        ? 'bg-slate-900 border-slate-900 text-white shadow-sm'
                        : ov.hasLow
                          ? 'bg-amber-50/55 border-amber-200/90 hover:border-amber-400 text-slate-900'
                          : 'bg-white border-slate-200 hover:border-slate-300 text-slate-900'
                    } ${!m.active ? 'opacity-60' : ''}`}
                  >
                    <div className="min-w-0 flex items-center gap-2.5">
                      <span className="text-sm font-extrabold truncate">
                        {formatMachineLabel(m)}
                      </span>
                      <span
                        className={`px-1.5 py-0.5 text-[10px] font-semibold rounded shrink-0 ${
                          isSelected
                            ? 'bg-white/15 text-slate-200'
                            : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {MACHINE_TYPE_SHORT[m.type]}
                      </span>
                      {!m.active && (
                        <span
                          className={`px-1.5 py-0.5 text-[10px] font-semibold rounded shrink-0 ${
                            isSelected ? 'bg-slate-700 text-slate-300' : 'bg-slate-200 text-slate-500'
                          }`}
                        >
                          미사용
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {ov.hasLow && (
                        <span
                          className={`px-2 py-0.5 text-[10px] font-bold rounded-md whitespace-nowrap ${
                            isSelected
                              ? 'bg-amber-400 text-slate-950'
                              : 'bg-amber-100 text-amber-800 border border-amber-300'
                          }`}
                        >
                          보충필요
                        </span>
                      )}
                      <span
                        className={`text-xs font-bold font-mono-num whitespace-nowrap ${
                          isSelected ? 'text-sky-300' : 'text-slate-800'
                        }`}
                      >
                        잔여 {formatNumber(ov.totalQty)}개
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </aside>

        {/* Right: Replenish & Replace Console (Single DOM instance; full-screen sheet on mobile) */}
        <section
          className={
            isMobile
              ? mobileSheetOpen
                ? 'fixed inset-0 z-40 bg-slate-50 overflow-y-auto flex flex-col'
                : 'hidden'
              : 'xl:col-span-8 min-w-0'
          }
        >
          <div
            className={`rounded-2xl overflow-hidden ${frameStyle.wrapper} ${
              isMobile ? 'rounded-none border-x-0 border-t-0 flex-1 flex flex-col' : ''
            }`}
          >
            {/* Sticky Cabinet Header with [◀ 이전 기계] [다음 기계 ▶] */}
            <div
              className={`sticky top-0 z-10 px-4 py-3 flex flex-wrap items-center justify-between gap-2 ${frameStyle.headerBg}`}
            >
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <span
                  className={`px-2.5 py-1 rounded-lg text-xs font-extrabold whitespace-nowrap shrink-0 ${frameStyle.badge}`}
                >
                  {formatMachineLabel(selectedMachine)} · {frameStyle.cabinetLabel}
                </span>
                {!isMobile && (
                  <span className="text-xs font-semibold text-slate-600 font-mono-num whitespace-nowrap">
                    총 잔여 {formatNumber(selectedOverview?.totalQty ?? 0)}개
                  </span>
                )}
                <span
                  title={`전일(${prevDateStr}) 기준 · 동일 매장 매출`}
                  className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium font-mono-num tabular-nums text-slate-700 bg-white/90 border border-slate-200/90 rounded-lg whitespace-nowrap"
                >
                  <span>전일 매출</span>
                  <strong
                    className={
                      selectedMachinePrevRevenue.hasRevenue
                        ? 'text-slate-900 font-semibold'
                        : 'text-slate-400 font-normal'
                    }
                  >
                    {selectedMachinePrevRevenue.hasRevenue
                      ? formatKRW(selectedMachinePrevRevenue.revenue)
                      : '-'}
                  </strong>
                </span>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  disabled={!prevMachine}
                  onClick={() => prevMachine && handleSelectMachine(prevMachine.id)}
                  className={`inline-flex items-center gap-0.5 px-2.5 py-1.5 text-xs font-bold rounded-lg border transition-colors disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap ${frameStyle.navBtn}`}
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">이전 기계</span>
                  <span className="sm:hidden">이전</span>
                </button>
                <button
                  type="button"
                  disabled={!nextMachine}
                  onClick={() => nextMachine && handleSelectMachine(nextMachine.id)}
                  className={`inline-flex items-center gap-0.5 px-2.5 py-1.5 text-xs font-bold rounded-lg border transition-colors disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap ${frameStyle.navBtn}`}
                >
                  <span className="hidden sm:inline">다음 기계</span>
                  <span className="sm:hidden">다음</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
                {isMobile && (
                  <button
                    type="button"
                    onClick={() => {
                      flushAllPendingDrafts();
                      setMobileSheetOpen(false);
                    }}
                    aria-label="닫기"
                    className="ml-1 inline-flex items-center justify-center w-8 h-8 rounded-lg bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>

            {/* Body */}
            <div className={`p-4 ${isMobile ? 'flex-1 pb-10' : ''}`}>
              {selectedMachine.type === 'locker' ? (
                renderLockerDetailPanel()
              ) : selectedMachine.type === 'quad' ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  {selectedMachine.slots
                    .slice()
                    .sort((a, b) => a.slotIndex - b.slotIndex)
                    .map((slot) => renderReplenishSlotCard(slot, false))}
                </div>
              ) : (
                <div className="max-w-xl mx-auto">
                  {selectedMachine.slots[0] &&
                    renderReplenishSlotCard(selectedMachine.slots[0], true)}
                </div>
              )}
            </div>
          </div>
        </section>
      </div>

      {/* Modal 1: [새 제품 교체] (Recall + Optional New Initial Setting) */}
      {replaceModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="새 제품 교체"
        >
          <form
            onSubmit={handleConfirmReplace}
            className="w-full max-w-md bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden"
          >
            <div className="px-5 py-4 bg-teal-50 border-b border-teal-100 flex items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-teal-950">
                  {replaceModal.oldProductName || replaceModal.oldQty > 0
                    ? '새 제품 교체 (회수 → 초기 세팅)'
                    : '새 제품 초기 세팅'}
                </h2>
                <p className="text-[11px] text-teal-800 mt-0.5">
                  {replaceModal.machineLabel} · {replaceModal.slotIndex}번 칸 · 일일 상세 정산 로그에 즉시 반영됩니다.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setReplaceModal(null)}
                aria-label="닫기"
                className="p-1.5 text-teal-700 hover:bg-teal-100 rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              {/* Step 1: Recall existing product if present */}
              {(replaceModal.oldProductName || replaceModal.oldQty > 0) && (
                <div className="p-3.5 rounded-xl bg-amber-50/70 border border-amber-200 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-amber-950">
                      기존 제품: {replaceModal.oldProductName || '(이름 없음)'}
                    </span>
                    <span className="font-mono-num text-amber-800">
                      기계 {replaceModal.oldQty}개
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <label className="text-xs font-medium text-amber-900">
                      공용 창고로 회수할 수량
                    </label>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="number"
                        inputMode="numeric"
                        min={0}
                        value={replaceRecallQty}
                        onFocus={(e) => e.currentTarget.select()}
                        onChange={(e) =>
                          setReplaceRecallQty(sanitizeNonNegativeIntInput(e.target.value))
                        }
                        className="w-20 px-2.5 py-1.5 text-right text-sm font-bold font-mono-num text-slate-900 bg-white border border-amber-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500"
                      />
                      <span className="text-xs text-amber-900">개</span>
                    </div>
                  </div>
                </div>
              )}

              {/* Step 2: New product entry (protected local draft, onMouseDown autocomplete) */}
              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    새 제품명 {(replaceModal.oldProductName || replaceModal.oldQty > 0) && '(비우면 회수 후 빈 칸 유지)'}
                  </label>
                  <ImeTextInput
                    value={replaceNewName}
                    suggestions={knownProducts}
                    onChangeValue={setReplaceNewName}
                    onSelectSuggestion={setReplaceNewName}
                    placeholder="제품명 입력 또는 목록 선택..."
                    ariaLabel="새 제품명"
                    className="w-full px-3 py-2 text-sm font-medium text-slate-900 bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-500"
                  />
                </div>

                {replaceModal.machineType === 'locker' && (
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">
                      칸 별칭 (선택 · 미니맵 표시용)
                    </label>
                    <ImeTextInput
                      value={replaceNewAlias}
                      onChangeValue={setReplaceNewAlias}
                      placeholder="예: 산리오 키링"
                      ariaLabel="새 제품 칸 별칭"
                      className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-500"
                    />
                  </div>
                )}

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      초기 투입 수량
                    </label>
                    <input
                      type="number"
                      inputMode="numeric"
                      min={0}
                      value={replaceInitQty}
                      onFocus={(e) => e.currentTarget.select()}
                      onChange={(e) =>
                        setReplaceInitQty(sanitizeNonNegativeIntInput(e.target.value))
                      }
                      className="w-full px-3 py-2 text-right text-sm font-bold font-mono-num text-slate-900 bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      세팅갯수 (선택)
                    </label>
                    <input
                      type="number"
                      inputMode="numeric"
                      min={0}
                      value={replaceParQty}
                      placeholder={
                        replaceModal.oldParLevel > 0 ? String(replaceModal.oldParLevel) : '미지정'
                      }
                      onFocus={(e) => e.currentTarget.select()}
                      onChange={(e) =>
                        setReplaceParQty(sanitizeNonNegativeIntInput(e.target.value))
                      }
                      className="w-full px-3 py-2 text-right text-sm font-bold font-mono-num text-slate-900 bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-500"
                    />
                  </div>
                </div>
              </div>
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setReplaceModal(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-xl cursor-pointer"
              >
                취소
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-bold text-white bg-teal-600 hover:bg-teal-700 rounded-xl cursor-pointer"
              >
                {replaceNewName.trim() && (Number(replaceInitQty) || 0) > 0
                  ? replaceModal.oldProductName || replaceModal.oldQty > 0
                    ? '회수 후 교체 완료'
                    : '초기 세팅 완료'
                  : replaceModal.oldProductName || replaceModal.oldQty > 0
                    ? '창고 회수 · 비우기'
                    : '닫기'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal 2: [⚙️ 기계 설정] (Hardware Management) */}
      {settingsModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="기계 설정"
        >
          <div className="w-full max-w-lg bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden max-h-[90vh] flex flex-col">
            <div className="px-5 py-4 bg-slate-900 text-white flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Settings className="w-4 h-4 text-sky-400" />
                <h2 className="text-sm font-bold">기계 하드웨어 설정</h2>
              </div>
              <button
                type="button"
                onClick={() => setSettingsModalOpen(false)}
                aria-label="닫기"
                className="p-1.5 text-slate-300 hover:text-white hover:bg-white/10 rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-5 overflow-y-auto clean-scroll">
              {/* Machine count +/- */}
              <div className="flex items-center justify-between gap-4 p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                <div>
                  <p className="text-xs font-bold text-slate-900">전체 기계 수량</p>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    가동 {activeCount} / 총 {state.machines.length}대 (기본 20대)
                  </p>
                </div>
                <div className="inline-flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={state.machines.length <= 1}
                    onClick={() => handleStepMachineCount(-1)}
                    aria-label="기계 수량 1대 감소"
                    className="w-9 h-9 inline-flex items-center justify-center rounded-lg bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
                  >
                    <Minus className="w-4 h-4" />
                  </button>
                  <span className="w-10 text-center text-sm font-bold font-mono-num text-slate-900">
                    {state.machines.length}
                  </span>
                  <button
                    type="button"
                    disabled={state.machines.length >= 100}
                    onClick={() => handleStepMachineCount(1)}
                    aria-label="기계 수량 1대 증가"
                    className="w-9 h-9 inline-flex items-center justify-center rounded-lg bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Select machine to configure */}
              <div className="space-y-3">
                <label className="block text-xs font-bold text-slate-700">설정할 기계 선택</label>
                <select
                  value={settingsMachine.id}
                  onChange={(e) => {
                    setSettingsMachineId(Number(e.target.value));
                    setConfirmResetAll(false);
                  }}
                  className="w-full px-3 py-2 text-sm font-semibold text-slate-900 bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600"
                >
                  {state.machines
                    .slice()
                    .sort((a, b) => a.id - b.id)
                    .map((m) => (
                      <option key={m.id} value={m.id}>
                        {formatMachineLabel(m)} · {MACHINE_TYPE_SHORT[m.type]} ({m.active ? '사용 중' : '미사용'})
                      </option>
                    ))}
                </select>
              </div>

              {/* Selected machine settings */}
              <div className="space-y-4 p-4 rounded-xl border border-slate-200 bg-white">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    기계 이름 / 별칭
                  </label>
                  <ImeTextInput
                    key={settingsMachine.id}
                    value={settingsMachine.name}
                    onChangeValue={(nextName) =>
                      onUpdateMachine(settingsMachine.id, (m) => ({
                        ...m,
                        name: nextName || `${m.id}번`,
                      }))
                    }
                    placeholder={`${settingsMachine.id}번`}
                    ariaLabel="기계 이름"
                    className="w-full px-3 py-2 text-sm font-bold text-slate-900 bg-slate-50 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>

                <div className="flex items-center justify-between gap-3">
                  <span className="text-xs font-semibold text-slate-700">가동 상태</span>
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateMachine(settingsMachine.id, (m) => ({ ...m, active: !m.active }))
                    }
                    className={`px-3.5 py-2 text-xs font-bold rounded-xl border transition-colors cursor-pointer ${
                      settingsMachine.active
                        ? 'bg-emerald-600 text-white border-emerald-600 hover:bg-emerald-700'
                        : 'bg-slate-100 text-slate-700 border-slate-300 hover:bg-slate-200'
                    }`}
                  >
                    {settingsMachine.active ? '사용 중 (클릭 시 미사용)' : '미사용 (클릭 시 사용)'}
                  </button>
                </div>

                <div className="space-y-2">
                  <span className="block text-xs font-semibold text-slate-700">
                    기계 종류 ({MACHINE_SLOT_CAPACITY[settingsMachine.type]}칸)
                  </span>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                    {(['single', 'rotating', 'quad', 'locker'] as MachineType[]).map((t) => (
                      <button
                        key={t}
                        type="button"
                        onClick={() => onChangeMachineType(settingsMachine.id, t)}
                        className={`px-2.5 py-2 text-xs font-semibold rounded-xl border transition-colors cursor-pointer ${
                          settingsMachine.type === t
                            ? 'bg-blue-600 text-white border-blue-600'
                            : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        {MACHINE_TYPE_LABELS[t]}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="pt-3 border-t border-slate-200 flex items-center justify-between gap-2">
                  <span className="text-xs text-slate-500">기계 내 모든 칸 데이터 비우기</span>
                  {confirmResetAll ? (
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          onResetMachineSlots(settingsMachine.id);
                          setConfirmResetAll(false);
                        }}
                        className="px-3 py-1.5 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 rounded-lg cursor-pointer"
                      >
                        초기화 확인
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmResetAll(false)}
                        className="px-2.5 py-1.5 text-xs font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                      >
                        취소
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmResetAll(true)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>전체 칸 초기화</span>
                    </button>
                  )}
                </div>
              </div>
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex justify-end">
              <button
                type="button"
                onClick={() => setSettingsModalOpen(false)}
                className="px-4 py-2 text-xs font-bold text-white bg-slate-900 hover:bg-slate-800 rounded-xl cursor-pointer"
              >
                완료
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
