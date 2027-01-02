import type {
  AppState,
  DailyRecord,
  DaySummary,
  MachineAnalytics,
  MachineConfig,
  MachineProfitabilityItem,
  MachineSlot,
  MachineType,
  ProductInventorySummary,
  PurchaseRecord,
  ReplenishmentAlert,
  SlotProductHistoryEntry,
  SlotStockLocation,
  StoreBranch,
  StoreMachineStockSummary,
  SupplyLogItem,
} from '../types.ts';

export const MACHINE_TYPE_LABELS: Record<MachineType, string> = {
  single: '1종류형',
  rotating: '회전형(혼합)',
  quad: '4종류형',
  locker: '관물대 (40종)',
};

export const MACHINE_TYPE_SHORT: Record<MachineType, string> = {
  single: '1종',
  rotating: '회전',
  quad: '4종',
  locker: '관물대',
};

export const MACHINE_SLOT_CAPACITY: Record<MachineType, number> = {
  single: 1,
  rotating: 1,
  quad: 4,
  locker: 40,
};

export function formatKRW(value: number): string {
  const rounded = Math.round(value || 0);
  return `₩${rounded.toLocaleString('ko-KR')}`;
}

export function formatNumber(value: number): string {
  return Math.round(value || 0).toLocaleString('ko-KR');
}

export function formatCompactKRW(value: number): string {
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  if (abs >= 100000000) {
    return `${sign}${(abs / 100000000).toFixed(1)}억`;
  }
  if (abs >= 10000) {
    const man = abs / 10000;
    return `${sign}${Number.isInteger(man) ? man.toLocaleString('ko-KR') : man.toFixed(1)}만`;
  }
  return `${sign}${Math.round(abs).toLocaleString('ko-KR')}`;
}

export function getTodayStr(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getWeekdayKo(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  const days = ['일', '월', '화', '수', '목', '금', '토'];
  return days[dt.getDay()] ?? '';
}

export function normalizeProductName(name: string): string {
  return name.trim().replace(/\s+/g, ' ');
}

const LEGACY_GENERIC_MACHINE_SUFFIX =
  '(번|기계|크레인|대형\\s*인형|4구\\s*중형|중형\\s*4구|프리미엄\\s*관물대|관물대|캐릭터\\s*잡화|예비\\s*기계|인형)';

export function normalizeMachineName(id: number, rawName?: string): string {
  const raw = (rawName || '').trim();
  const base = `${id}번`;
  if (!raw) return base;
  const genericPattern = new RegExp(`^#?0?${id}번?(\\s*${LEGACY_GENERIC_MACHINE_SUFFIX})?$`);
  if (genericPattern.test(raw)) {
    return base;
  }
  return raw;
}

export function formatMachineLabel(machine: Pick<MachineConfig, 'id' | 'name'>): string {
  const raw = (machine.name || '').trim();
  const base = `${machine.id}번`;
  if (!raw) return base;
  const genericPattern = new RegExp(
    `^#?0?${machine.id}번?(\\s*${LEGACY_GENERIC_MACHINE_SUFFIX})?$`
  );
  if (genericPattern.test(raw)) {
    return base;
  }
  if (raw.startsWith(base)) {
    return raw;
  }
  return `${base} · ${raw}`;
}

export function resizeMachineSlots(
  existingSlots: MachineSlot[],
  newType: MachineType
): MachineSlot[] {
  const targetCount = MACHINE_SLOT_CAPACITY[newType];
  const slotMap = new Map<number, MachineSlot>();
  for (const s of existingSlots) {
    slotMap.set(s.slotIndex, s);
  }
  const result: MachineSlot[] = [];
  for (let i = 1; i <= targetCount; i++) {
    const prev = slotMap.get(i);
    if (prev) {
      result.push(prev);
    } else {
      result.push({
        slotIndex: i,
        productName: '',
        quantity: 0,
        unitPrice: 0,
        parLevel: newType === 'locker' ? 3 : newType === 'quad' ? 10 : 25,
        salePrice: 0,
        totalPicked: 0,
        todayPicked: 0,
        pickedDate: '',
        productHistory: [],
      });
    }
  }
  return result;
}

export function getSlotLiveMetrics(slot: MachineSlot, activeDate: string) {
  const machineStock = Math.max(0, Math.round(Number(slot.quantity) || 0));
  const unitPrice = Math.max(0, Math.round(Number(slot.unitPrice) || 0));
  const hasProduct = Boolean((slot.productName || '').trim());
  const salePrice =
    slot.salePrice !== undefined && slot.salePrice > 0
      ? Math.round(Number(slot.salePrice))
      : unitPrice > 0
        ? Math.round((unitPrice * 2) / 500) * 500
        : hasProduct
          ? 10000
          : 0;
  const todayPicked =
    slot.pickedHistory && Object.prototype.hasOwnProperty.call(slot.pickedHistory, activeDate)
      ? Math.max(0, Math.round(Number(slot.pickedHistory[activeDate]) || 0))
      : slot.pickedDate === activeDate
        ? Math.max(0, Math.round(Number(slot.todayPicked) || 0))
        : 0;
  const totalPicked = Math.max(todayPicked, Math.round(Number(slot.totalPicked) || 0));
  const todaySales = todayPicked * salePrice;
  const todayCost = todayPicked * unitPrice;
  const todayNetProfit = todaySales - todayCost;
  const machineStockValue = machineStock * unitPrice;

  return {
    machineStock,
    unitPrice,
    salePrice,
    todayPicked,
    totalPicked,
    todaySales,
    todayCost,
    todayNetProfit,
    machineStockValue,
  };
}

export function isBaselineTargetMachineType(type?: MachineType): boolean {
  return type === 'single' || type === 'quad';
}

export function resolvePurchaseAmounts(
  p: Pick<
    PurchaseRecord,
    'quantity' | 'unitPrice' | 'totalAmount' | 'supplyAmount' | 'vatAmount' | 'vatIncluded'
  >
): {
  quantity: number;
  unitPrice: number; // VAT 포함 실단가
  supplyAmount: number;
  vatAmount: number;
  totalAmount: number; // 공급가액 + 부가세
  perUnitSupply: number;
  perUnitVat: number;
  vatIncluded: boolean;
} {
  const quantity = Math.max(0, Math.round(Number(p.quantity) || 0));
  const storedUnitPrice = Math.max(0, Math.round(Number(p.unitPrice) || 0));
  const storedTotal = Math.max(0, Math.round(Number(p.totalAmount) || 0));
  const hasExplicitBreakdown =
    typeof p.supplyAmount === 'number' &&
    Number.isFinite(p.supplyAmount) &&
    p.supplyAmount >= 0 &&
    typeof p.vatAmount === 'number' &&
    Number.isFinite(p.vatAmount) &&
    p.vatAmount >= 0;

  let supplyAmount: number;
  let vatAmount: number;
  let totalAmount: number;

  if (hasExplicitBreakdown) {
    supplyAmount = Math.round(p.supplyAmount!);
    vatAmount = Math.round(p.vatAmount!);
    totalAmount = storedTotal > 0 ? storedTotal : supplyAmount + vatAmount;
    if (supplyAmount + vatAmount !== totalAmount && supplyAmount <= totalAmount) {
      vatAmount = totalAmount - supplyAmount;
    }
  } else {
    totalAmount = storedTotal > 0 ? storedTotal : quantity * storedUnitPrice;
    supplyAmount = Math.round(totalAmount / 1.1);
    vatAmount = Math.max(0, totalAmount - supplyAmount);
  }

  const unitPrice =
    quantity > 0 ? Math.round(totalAmount / quantity) : storedUnitPrice;
  const perUnitSupply =
    quantity > 0 ? Math.round(supplyAmount / quantity) : Math.round(unitPrice / 1.1);
  const perUnitVat = Math.max(0, unitPrice - perUnitSupply);

  return {
    quantity,
    unitPrice,
    supplyAmount,
    vatAmount,
    totalAmount,
    perUnitSupply,
    perUnitVat,
    vatIncluded: p.vatIncluded ?? true,
  };
}

function mergeSharedPurchases(
  ...lists: Array<PurchaseRecord[] | undefined>
): PurchaseRecord[] {
  const dedup = new Map<string, PurchaseRecord>();
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const p of list) {
      if (!p || !p.id) continue;
      if (!dedup.has(p.id)) {
        dedup.set(p.id, p);
      }
    }
  }
  return Array.from(dedup.values());
}

export function getAllStores(state: AppState): StoreBranch[] {
  const sharedPurchases = Array.isArray(state.purchases) ? state.purchases : [];
  if (Array.isArray(state.stores) && state.stores.length > 0) {
    const activeId = state.activeStoreId || state.stores[0].id;
    return state.stores.map((s) =>
      s.id === activeId
        ? {
            ...s,
            name: state.storeName || s.name,
            machines: state.machines,
            purchases: sharedPurchases,
            dailyRecords: state.dailyRecords,
          }
        : {
            ...s,
            purchases: sharedPurchases,
          }
    );
  }
  return [
    {
      id: state.activeStoreId || 'primary',
      name: state.storeName || '1호점',
      machines: state.machines || [],
      purchases: sharedPurchases,
      dailyRecords: state.dailyRecords || {},
    },
  ];
}

export function normalizeAppState(raw: AppState, preferredStoreId?: string): AppState {
  const legacyPurchases = Array.isArray(raw.purchases) ? raw.purchases : [];
  const branchPurchaseLists = Array.isArray(raw.stores)
    ? raw.stores.map((s) => s.purchases)
    : [];
  const sharedPurchases = mergeSharedPurchases(legacyPurchases, ...branchPurchaseLists);

  const existingStores: StoreBranch[] =
    Array.isArray(raw.stores) && raw.stores.length > 0
      ? raw.stores.map((s, idx) => {
          const storeId = s.id || (idx === 0 ? 'primary' : `store_${idx}`);
          return {
            id: storeId,
            name: (s.name || '1호점').trim() || '1호점',
            machines: (Array.isArray(s.machines) ? s.machines : []).map((m) => ({
              ...m,
              name: normalizeMachineName(m.id, m.name),
            })),
            purchases: sharedPurchases,
            dailyRecords: s.dailyRecords && typeof s.dailyRecords === 'object' ? s.dailyRecords : {},
          };
        })
      : [
          {
            id: raw.activeStoreId || 'primary',
            name: (raw.storeName || '1호점').trim() || '1호점',
            machines: (Array.isArray(raw.machines) ? raw.machines : []).map((m) => ({
              ...m,
              name: normalizeMachineName(m.id, m.name),
            })),
            purchases: sharedPurchases,
            dailyRecords:
              raw.dailyRecords && typeof raw.dailyRecords === 'object' ? raw.dailyRecords : {},
          },
        ];

  const targetId = preferredStoreId || raw.activeStoreId || existingStores[0].id;
  const active =
    existingStores.find((s) => s.id === targetId) ?? existingStores[0];

  return {
    storeName: active.name,
    activeStoreId: active.id,
    stores: existingStores,
    machines: active.machines,
    purchases: sharedPurchases,
    dailyRecords: active.dailyRecords,
  };
}

export function zeroOutAppStateRecords(raw: AppState, preferredStoreId?: string): AppState {
  const normalized = normalizeAppState(raw, preferredStoreId);
  const zeroedStores: StoreBranch[] = getAllStores(normalized).map((branch) => ({
    ...branch,
    machines: branch.machines.map((m) => ({
      ...m,
      slots: m.slots.map((s) => ({
        slotIndex: s.slotIndex,
        productName: '',
        quantity: 0,
        unitPrice: 0,
        parLevel: s.parLevel,
        salePrice: 0,
        totalPicked: 0,
        todayPicked: 0,
        pickedDate: '',
        pickedHistory: {},
        productHistory: [],
      })),
    })),
    purchases: [],
    dailyRecords: {},
  }));

  const active =
    zeroedStores.find((s) => s.id === normalized.activeStoreId) ?? zeroedStores[0];

  return {
    storeName: active.name,
    activeStoreId: active.id,
    stores: zeroedStores,
    machines: active.machines,
    purchases: [],
    dailyRecords: {},
  };
}

export function isProductLockerPool(
  productName: string,
  purchases: PurchaseRecord[]
): boolean {
  const key = normalizeProductName(productName).toLowerCase();
  if (!key) return false;
  return purchases.some(
    (p) =>
      p.isLockerPool === true &&
      normalizeProductName(p.productName).toLowerCase() === key
  );
}

/**
 * Finds the VAT-inclusive unit price for a given product name from the shared warehouse purchase records.
 * - Normal products: uses the most recent purchase's VAT-inclusive unit price.
 * - Locker pool products (`isLockerPool: true`): uses the weighted-average VAT-inclusive unit price
 *   (cumulative totalAmount / cumulative quantity).
 */
export function lookupProductUnitPrice(
  productName: string,
  state: AppState
): number | null {
  const key = normalizeProductName(productName).toLowerCase();
  if (!key) return null;

  const matching = state.purchases
    .filter((p) => normalizeProductName(p.productName).toLowerCase() === key)
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));

  if (matching.length > 0) {
    const isPool = matching.some((p) => p.isLockerPool === true);
    if (isPool) {
      let totalQty = 0;
      let totalAmount = 0;
      for (const p of matching) {
        const resolved = resolvePurchaseAmounts(p);
        totalQty += resolved.quantity;
        totalAmount += resolved.totalAmount;
      }
      if (totalQty > 0) {
        return Math.round(totalAmount / totalQty);
      }
    }
    return resolvePurchaseAmounts(matching[0]).unitPrice;
  }

  // Fallback: check active store's and other stores' existing machine slots that have a non-zero price
  for (const m of state.machines) {
    for (const s of m.slots) {
      if (normalizeProductName(s.productName).toLowerCase() === key && s.unitPrice > 0) {
        return s.unitPrice;
      }
    }
  }
  for (const branch of getAllStores(state)) {
    for (const m of branch.machines) {
      for (const s of m.slots) {
        if (normalizeProductName(s.productName).toLowerCase() === key && s.unitPrice > 0) {
          return s.unitPrice;
        }
      }
    }
  }
  return null;
}

export function getKnownProductNames(state: AppState): string[] {
  const set = new Set<string>();
  for (const p of state.purchases) {
    const n = normalizeProductName(p.productName);
    if (n) set.add(n);
  }
  for (const branch of getAllStores(state)) {
    for (const m of branch.machines) {
      for (const s of m.slots) {
        const n = normalizeProductName(s.productName);
        if (n) set.add(n);
        if (Array.isArray(s.productHistory)) {
          for (const h of s.productHistory) {
            const hn = normalizeProductName(h.productName);
            if (hn) set.add(hn);
          }
        }
      }
    }
  }
  return Array.from(set).sort((a, b) => a.localeCompare(b, 'ko'));
}

export function computeMachineStockTotals(machine: MachineConfig): {
  totalQty: number;
  totalAmount: number;
  filledSlots: number;
} {
  let totalQty = 0;
  let totalAmount = 0;
  let filledSlots = 0;
  for (const slot of machine.slots) {
    const qty = Math.max(0, Number(slot.quantity) || 0);
    const price = Math.max(0, Number(slot.unitPrice) || 0);
    if (slot.productName.trim() || qty > 0) {
      filledSlots += 1;
    }
    totalQty += qty;
    totalAmount += qty * price;
  }
  return { totalQty, totalAmount, filledSlots };
}

export interface MachineDaySupplyTotals {
  replenishQty: number;
  replenishAmount: number;
  initialQty: number;
  initialAmount: number;
}

export interface MachineDayActiveCycleTotals {
  initialQty: number;
  initialAmount: number;
  replenishQty: number;
  replenishAmount: number;
  dispenseQty: number;
}

/**
 * Sorts a day's supply logs chronologically by numeric `createdAt` timestamp when present,
 * falling back to original array insertion order as tie-breaker for legacy logs.
 */
export function sortSupplyLogsChronologically(
  supplyLogs: SupplyLogItem[]
): SupplyLogItem[] {
  return (supplyLogs || [])
    .map((log, idx) => ({ log, idx }))
    .sort((a, b) => {
      const ta =
        typeof a.log.createdAt === 'number' &&
        Number.isFinite(a.log.createdAt) &&
        a.log.createdAt > 0
          ? a.log.createdAt
          : null;
      const tb =
        typeof b.log.createdAt === 'number' &&
        Number.isFinite(b.log.createdAt) &&
        b.log.createdAt > 0
          ? b.log.createdAt
          : null;
      if (ta !== null && tb !== null && ta !== tb) {
        return ta - tb;
      }
      // For same-slot logs missing timestamps (or with identical timestamps),
      // deterministically order: recall -> non-audit initial -> supply -> dispense -> audit adjustment
      // so same-day [회수] → [초기] → [보충] always settles on the newly initialized state.
      const sameSlot =
        a.log.machineId === b.log.machineId && a.log.slotIndex === b.log.slotIndex;
      if (sameSlot) {
        const rank = (l: SupplyLogItem): number => {
          if (l.type === 'recall') return 0;
          if (l.type === 'return') return 1;
          if (l.type === 'initial' && !isAuditAdjustmentLog(l)) return 2;
          if (!l.type || l.type === 'supply') return 3;
          if (l.type === 'dispense' && !isAuditAdjustmentLog(l)) return 4;
          return 5;
        };
        const ra = rank(a.log);
        const rb = rank(b.log);
        if (ra !== rb) return ra - rb;
      }
      return a.idx - b.idx;
    })
    .map((entry) => entry.log);
}

function computeSingleSlotProductStockAsOf(
  machineId: number,
  slotIndex: number,
  productName: string,
  dailyRecords: Record<string, DailyRecord>,
  asOfDate: string
): number {
  const targetKey = normalizeProductName(productName).toLowerCase();
  if (!targetKey) return 0;

  let balance = 0;
  let activeKey = '';
  const sortedRecords = Object.values(dailyRecords || {})
    .filter((rec) => rec.date <= asOfDate)
    .sort((a, b) => a.date.localeCompare(b.date));

  for (const rec of sortedRecords) {
    for (const log of sortSupplyLogsChronologically(rec.supplyLogs || [])) {
      if (log.machineId !== machineId || log.slotIndex !== slotIndex) continue;
      const qty = Math.max(0, Math.round(Number(log.quantity) || 0));
      const cleanName = normalizeProductName(log.productName || '');
      const isPlaceholder = isPlaceholderSlotProductName(cleanName, machineId, slotIndex);
      const nameKey = isPlaceholder ? '' : cleanName.toLowerCase();

      if (log.type === 'recall') {
        if (!nameKey || nameKey === targetKey || (!activeKey && balance > 0)) {
          balance = 0;
          if (!nameKey || activeKey === nameKey) activeKey = '';
        }
      } else if (log.type === 'return' || log.type === 'dispense') {
        const prodKey = nameKey || activeKey;
        if (prodKey === targetKey) {
          balance = Math.max(0, balance - qty);
        }
      } else {
        const prodKey = nameKey || activeKey;
        if (prodKey === targetKey) {
          balance = Math.max(0, balance + qty);
        }
        if (nameKey) activeKey = nameKey;
      }
    }
  }

  return balance;
}

/**
 * Aggregates each slot's ACTIVE cycle only (starting from its most recent non-audit
 * [초기 세팅] reset point or cleared after [회수]), so pre-replacement dispenses/supplies
 * from a previous product do not bleed into the left machine table or right machine summary.
 * Full-day cost/profit and inventory summaries continue to use ALL logs unchanged.
 */
export function computeDayActiveCycleByMachine(
  supplyLogs: SupplyLogItem[]
): Map<number, MachineDayActiveCycleTotals> {
  const ordered = sortSupplyLogsChronologically(supplyLogs);
  const slotMap = new Map<
    string,
    {
      machineId: number;
      initialQty: number;
      initialAmount: number;
      replenishQty: number;
      replenishAmount: number;
      dispenseQty: number;
    }
  >();

  for (const log of ordered) {
    const qty = Math.max(0, Math.round(Number(log.quantity) || 0));
    const unitPrice = Math.max(0, Math.round(Number(log.unitPrice) || 0));
    const rawAmount = Number(log.totalAmount) || 0;
    const slotKey = `${log.machineId}::${log.slotIndex}`;
    const prev = slotMap.get(slotKey) ?? {
      machineId: log.machineId,
      initialQty: 0,
      initialAmount: 0,
      replenishQty: 0,
      replenishAmount: 0,
      dispenseQty: 0,
    };

    if (log.type === 'recall') {
      if (log.isMixed) {
        // Mixed-item recall does not reset sibling products inside the slot
        continue;
      }
      // Recall clears the active cycle for this slot
      slotMap.set(slotKey, {
        machineId: log.machineId,
        initialQty: 0,
        initialAmount: 0,
        replenishQty: 0,
        replenishAmount: 0,
        dispenseQty: 0,
      });
    } else if (log.type === 'initial' && !isAuditAdjustmentLog(log) && !log.isMixed) {
      // New non-audit [초기 세팅] establishes a fresh Reset Point for this slot
      slotMap.set(slotKey, {
        machineId: log.machineId,
        initialQty: qty,
        initialAmount: rawAmount > 0 ? rawAmount : qty * unitPrice,
        replenishQty: 0,
        replenishAmount: 0,
        dispenseQty: 0,
      });
    } else if (log.type === 'initial') {
      // Audit adjustment (+initial) or mixed-product initial setup
      slotMap.set(slotKey, {
        ...prev,
        initialQty: prev.initialQty + qty,
        initialAmount: prev.initialAmount + rawAmount,
      });
    } else if (log.type === 'dispense') {
      slotMap.set(slotKey, {
        ...prev,
        dispenseQty: prev.dispenseQty + qty,
      });
    } else if (log.type === 'return') {
      slotMap.set(slotKey, {
        ...prev,
        replenishQty: Math.max(0, prev.replenishQty - qty),
        replenishAmount: Math.max(0, prev.replenishAmount - rawAmount),
      });
    } else {
      // 'supply' | undefined
      slotMap.set(slotKey, {
        ...prev,
        replenishQty: prev.replenishQty + qty,
        replenishAmount: prev.replenishAmount + rawAmount,
      });
    }
  }

  const result = new Map<number, MachineDayActiveCycleTotals>();
  for (const slot of slotMap.values()) {
    const prev = result.get(slot.machineId) ?? {
      initialQty: 0,
      initialAmount: 0,
      replenishQty: 0,
      replenishAmount: 0,
      dispenseQty: 0,
    };
    result.set(slot.machineId, {
      initialQty: prev.initialQty + slot.initialQty,
      initialAmount: prev.initialAmount + slot.initialAmount,
      replenishQty: prev.replenishQty + slot.replenishQty,
      replenishAmount: prev.replenishAmount + slot.replenishAmount,
      dispenseQty: prev.dispenseQty + slot.dispenseQty,
    });
  }

  return result;
}

/**
 * Aggregates a day's supplyLogs per machine using per-slot chronological net initial
 * calculation so same-slot [회수](recall) offsets that slot's [초기](initial) down to 0
 * without affecting other slots or unrelated replenishment logs.
 */
export function computeDaySupplyByMachine(
  supplyLogs: SupplyLogItem[]
): Map<number, MachineDaySupplyTotals> {
  const slotInitMap = new Map<
    string,
    { machineId: number; qty: number; amount: number }
  >();
  const machineSupplyMap = new Map<
    number,
    { replenishQty: number; replenishAmount: number }
  >();

  for (const log of supplyLogs || []) {
    if (log.type === 'dispense') continue;
    const qty = Math.max(0, Math.round(Number(log.quantity) || 0));
    const unitPrice = Math.max(0, Math.round(Number(log.unitPrice) || 0));
    const rawAmount = Number(log.totalAmount) || 0;
    const slotKey = log.isMixed
      ? `${log.machineId}::${log.slotIndex}::mix::${normalizeProductName(log.productName || '').toLowerCase()}`
      : `${log.machineId}::${log.slotIndex}`;

    if (log.type === 'initial') {
      const prev = slotInitMap.get(slotKey) ?? {
        machineId: log.machineId,
        qty: 0,
        amount: 0,
      };
      slotInitMap.set(slotKey, {
        machineId: log.machineId,
        qty: prev.qty + qty,
        amount: prev.amount + rawAmount,
      });
    } else if (log.type === 'recall') {
      const prev = slotInitMap.get(slotKey);
      if (prev && prev.qty > 0) {
        const nextQty = Math.max(0, prev.qty - qty);
        const recallAmt = rawAmount > 0 ? rawAmount : qty * unitPrice;
        const deductAmt =
          nextQty === 0
            ? prev.amount
            : Math.min(
                prev.amount,
                recallAmt > 0 ? recallAmt : Math.round(prev.amount * (qty / prev.qty))
              );
        slotInitMap.set(slotKey, {
          machineId: log.machineId,
          qty: nextQty,
          amount: Math.max(0, prev.amount - deductAmt),
        });
      }
    } else {
      const sign = log.type === 'return' ? -1 : 1;
      const prev = machineSupplyMap.get(log.machineId) ?? {
        replenishQty: 0,
        replenishAmount: 0,
      };
      machineSupplyMap.set(log.machineId, {
        replenishQty: prev.replenishQty + sign * qty,
        replenishAmount: prev.replenishAmount + sign * rawAmount,
      });
    }
  }

  const result = new Map<number, MachineDaySupplyTotals>();
  for (const [machineId, sup] of machineSupplyMap.entries()) {
    result.set(machineId, {
      replenishQty: sup.replenishQty,
      replenishAmount: sup.replenishAmount,
      initialQty: 0,
      initialAmount: 0,
    });
  }
  for (const slot of slotInitMap.values()) {
    if (slot.qty <= 0 && slot.amount <= 0) continue;
    const prev = result.get(slot.machineId) ?? {
      replenishQty: 0,
      replenishAmount: 0,
      initialQty: 0,
      initialAmount: 0,
    };
    result.set(slot.machineId, {
      ...prev,
      initialQty: prev.initialQty + slot.qty,
      initialAmount: prev.initialAmount + slot.amount,
    });
  }

  return result;
}

export function computeDaySummary(date: string, state: AppState): DaySummary {
  const record: DailyRecord | undefined = state.dailyRecords[date];
  let revenue = 0;
  let supplyAmount = 0;
  let supplyCount = 0;
  let initialAmount = 0;
  let initialCount = 0;

  if (record) {
    for (const val of Object.values(record.machineRevenues)) {
      revenue += Number(val) || 0;
    }
    const byMachine = computeDaySupplyByMachine(record.supplyLogs);
    for (const totals of byMachine.values()) {
      supplyAmount += totals.replenishAmount;
      supplyCount += totals.replenishQty;
      initialAmount += totals.initialAmount;
      initialCount += totals.initialQty;
    }
  }

  let dispenseCount = 0;
  for (const m of state.machines) {
    for (const slot of m.slots) {
      dispenseCount += getSlotLiveMetrics(slot, date).todayPicked;
    }
  }

  let purchaseAmount = 0;
  for (const p of state.purchases) {
    if (p.date === date && p.isOpeningStock !== true) {
      purchaseAmount += Number(p.totalAmount) || 0;
    }
  }

  const profit = revenue - supplyAmount;
  const hasData =
    revenue !== 0 ||
    supplyAmount !== 0 ||
    initialAmount !== 0 ||
    dispenseCount !== 0 ||
    purchaseAmount !== 0;

  return {
    date,
    revenue,
    supplyAmount,
    profit,
    purchaseAmount,
    supplyCount,
    initialAmount,
    initialCount,
    dispenseCount,
    hasData,
  };
}

export function computeMonthSummary(yearMonth: string, state: AppState) {
  // yearMonth: 'YYYY-MM'
  const [y, m] = yearMonth.split('-').map(Number);
  const daysInMonth = new Date(y, m, 0).getDate();

  let totalRevenue = 0;
  let totalSupply = 0;
  let totalInitial = 0;
  let totalProfit = 0;
  let totalPurchase = 0;
  let activeDays = 0;
  const daySummaries: Record<string, DaySummary> = {};

  for (let d = 1; d <= daysInMonth; d++) {
    const dateStr = `${yearMonth}-${String(d).padStart(2, '0')}`;
    const summary = computeDaySummary(dateStr, state);
    daySummaries[dateStr] = summary;
    totalRevenue += summary.revenue;
    totalSupply += summary.supplyAmount;
    totalInitial += summary.initialAmount;
    totalProfit += summary.profit;
    totalPurchase += summary.purchaseAmount;
    if (summary.hasData) activeDays += 1;
  }

  const marginPct = totalRevenue > 0 ? (totalProfit / totalRevenue) * 100 : 0;
  const cashflowProfit = totalRevenue - totalPurchase;

  return {
    yearMonth,
    daysInMonth,
    totalRevenue,
    totalSupply,
    totalInitial,
    totalProfit,
    totalPurchase,
    cashflowProfit,
    marginPct,
    activeDays,
    daySummaries,
  };
}

export interface MonthMachineStats {
  revenue: number;
  replenishAmount: number;
  initialAmount: number;
  inputCost: number;
  profit: number;
  marginPct: number;
}

/**
 * Aggregates a calendar month's cumulative revenue, VAT-inclusive input cost
 * (replenishment + net initial setting), profit, and margin percentage per machine.
 */
export function computeMonthMachineStats(
  yearMonth: string,
  dailyRecords: Record<string, DailyRecord>
): Map<number, MonthMachineStats> {
  const prefix = `${yearMonth}-`;
  const acc = new Map<
    number,
    { revenue: number; replenishAmount: number; initialAmount: number }
  >();

  const ensure = (machineId: number) => {
    let item = acc.get(machineId);
    if (!item) {
      item = { revenue: 0, replenishAmount: 0, initialAmount: 0 };
      acc.set(machineId, item);
    }
    return item;
  };

  for (const [recDate, rec] of Object.entries(dailyRecords || {})) {
    if (!recDate.startsWith(prefix) || !rec) continue;
    for (const [mKey, val] of Object.entries(rec.machineRevenues || {})) {
      const mId = Number(mKey);
      if (!Number.isFinite(mId)) continue;
      const rev = Number(val) || 0;
      if (rev !== 0) {
        ensure(mId).revenue += rev;
      }
    }
    const daySup = computeDaySupplyByMachine(rec.supplyLogs || []);
    for (const [mId, sup] of daySup.entries()) {
      if (sup.replenishAmount !== 0 || sup.initialAmount !== 0) {
        const entry = ensure(mId);
        entry.replenishAmount += sup.replenishAmount;
        entry.initialAmount += sup.initialAmount;
      }
    }
  }

  const result = new Map<number, MonthMachineStats>();
  for (const [mId, raw] of acc.entries()) {
    const inputCost = raw.replenishAmount + raw.initialAmount;
    const profit = raw.revenue - inputCost;
    const marginPct = raw.revenue > 0 ? (profit / raw.revenue) * 100 : 0;
    result.set(mId, {
      revenue: raw.revenue,
      replenishAmount: raw.replenishAmount,
      initialAmount: raw.initialAmount,
      inputCost,
      profit,
      marginPct,
    });
  }
  return result;
}

export function computeAllTimeCashflow(state: AppState) {
  let totalRevenue = 0;
  let totalReplenishCost = 0;
  let totalInitialAmount = 0;

  for (const rec of Object.values(state.dailyRecords)) {
    for (const val of Object.values(rec.machineRevenues || {})) {
      totalRevenue += Number(val) || 0;
    }
    const byMachine = computeDaySupplyByMachine(rec.supplyLogs || []);
    for (const totals of byMachine.values()) {
      totalInitialAmount += totals.initialAmount;
      totalReplenishCost += totals.replenishAmount;
    }
  }

  let totalPurchase = 0;
  for (const p of state.purchases) {
    if (p.isOpeningStock !== true) {
      totalPurchase += Number(p.totalAmount) || 0;
    }
  }

  return {
    totalRevenue,
    totalReplenishCost,
    totalInitialAmount,
    totalOperatingProfit: totalRevenue - totalReplenishCost,
    totalPurchase,
    cashflowProfit: totalRevenue - totalPurchase,
  };
}

export const AUDIT_LOG_MEMO_PREFIX = '현재 수량 실사';
export const LOCKER_DISPENSE_EMPTY_MEMO = '관물대 배출';

export type SupplyTimeSlot = 'morning' | 'afternoon' | 'extra';

export const SUPPLY_TIME_SLOT_LABELS: Record<SupplyTimeSlot, string> = {
  morning: '오전',
  afternoon: '오후',
  extra: '추가',
};

export const SUPPLY_SLOT_MEMOS: Record<SupplyTimeSlot, string> = {
  morning: '[보충-오전]',
  afternoon: '[보충-오후]',
  extra: '[보충-추가]',
};

export const LOCKER_DISPENSE_EMPTY_MEMOS: Record<SupplyTimeSlot, string> = {
  morning: '[배출-오전]',
  afternoon: '[배출-오후]',
  extra: '[배출-추가]',
};

export const LOCKER_RECALL_MEMOS: Record<SupplyTimeSlot, string> = {
  morning: '[회수-오전]',
  afternoon: '[회수-오후]',
  extra: '[회수-추가]',
};

export function isAuditAdjustmentLog(log: Pick<SupplyLogItem, 'memo'>): boolean {
  return Boolean(log.memo && log.memo.startsWith(AUDIT_LOG_MEMO_PREFIX));
}

export function isLockerDispenseEmptyLog(
  log: Pick<SupplyLogItem, 'type' | 'memo'>
): boolean {
  if (log.type !== 'dispense') return false;
  const memo = (log.memo || '').trim();
  return (
    memo === LOCKER_DISPENSE_EMPTY_MEMO ||
    memo === LOCKER_DISPENSE_EMPTY_MEMOS.morning ||
    memo === LOCKER_DISPENSE_EMPTY_MEMOS.afternoon ||
    memo === LOCKER_DISPENSE_EMPTY_MEMOS.extra
  );
}

export function parseLockerLogTimeSlot(
  log: Pick<SupplyLogItem, 'memo' | 'type'>
): SupplyTimeSlot | null {
  const memo = (log.memo || '').trim();
  if (!memo) return null;
  if (
    memo.startsWith(SUPPLY_SLOT_MEMOS.morning) ||
    memo.startsWith(LOCKER_DISPENSE_EMPTY_MEMOS.morning) ||
    memo.startsWith(LOCKER_RECALL_MEMOS.morning) ||
    memo.startsWith('보충-오전')
  ) {
    return 'morning';
  }
  if (
    memo.startsWith(SUPPLY_SLOT_MEMOS.afternoon) ||
    memo.startsWith(LOCKER_DISPENSE_EMPTY_MEMOS.afternoon) ||
    memo.startsWith(LOCKER_RECALL_MEMOS.afternoon) ||
    memo.startsWith('보충-오후')
  ) {
    return 'afternoon';
  }
  if (
    memo.startsWith(SUPPLY_SLOT_MEMOS.extra) ||
    memo.startsWith(LOCKER_DISPENSE_EMPTY_MEMOS.extra) ||
    memo.startsWith(LOCKER_RECALL_MEMOS.extra) ||
    memo.startsWith('보충-추가')
  ) {
    return 'extra';
  }
  return null;
}

export function parseSupplyTimeSlot(
  log: Pick<SupplyLogItem, 'memo' | 'type'>
): SupplyTimeSlot | null {
  if (log.type && log.type !== 'supply') return null;
  const memo = (log.memo || '').trim();
  if (memo.startsWith(SUPPLY_SLOT_MEMOS.morning) || memo.startsWith('보충-오전')) {
    return 'morning';
  }
  if (memo.startsWith(SUPPLY_SLOT_MEMOS.afternoon) || memo.startsWith('보충-오후')) {
    return 'afternoon';
  }
  if (memo.startsWith(SUPPLY_SLOT_MEMOS.extra) || memo.startsWith('보충-추가')) {
    return 'extra';
  }
  return null;
}

function isPlaceholderSlotProductName(
  rawName: string,
  machineId: number,
  slotIndex: number
): boolean {
  const clean = normalizeProductName(rawName).toLowerCase();
  if (!clean) return true;
  const p1 = `${machineId}번(${slotIndex}칸) 제품`.toLowerCase();
  const p2 = `${machineId}번(${slotIndex}칸) 기존 제품`.toLowerCase();
  return clean === p1 || clean === p2;
}

export function buildSlotHistoryFromLogs(
  slot: MachineSlot,
  machineId: number,
  dailyRecords: Record<string, DailyRecord>
): SlotProductHistoryEntry[] {
  const entries: SlotProductHistoryEntry[] = [];
  let openEntry: SlotProductHistoryEntry | null = null;
  let hadReset = false;

  const sortedRecords = Object.values(dailyRecords || {}).sort((a, b) =>
    a.date.localeCompare(b.date)
  );

  for (const rec of sortedRecords) {
    for (const log of sortSupplyLogsChronologically(rec.supplyLogs || [])) {
      if (log.machineId !== machineId || log.slotIndex !== slot.slotIndex) continue;
      if (log.isMixed) continue;

      if (log.type === 'recall') {
        const rawRecallName = normalizeProductName(log.productName || '');
        const recallName = isPlaceholderSlotProductName(rawRecallName, machineId, slot.slotIndex)
          ? ''
          : rawRecallName;
        const shouldCloseOpen =
          !recallName ||
          !openEntry?.productName ||
          openEntry.productName.toLowerCase() === recallName.toLowerCase();
        if (openEntry && shouldCloseOpen) {
          openEntry.endDate = rec.date;
          openEntry = null;
        }
        if (shouldCloseOpen) {
          hadReset = true;
        }
        continue;
      }

      if (log.type === 'return') {
        hadReset = true;
        continue;
      }

      if (isLockerDispenseEmptyLog(log)) {
        const rawDispName = normalizeProductName(log.productName || '');
        const dispName = isPlaceholderSlotProductName(rawDispName, machineId, slot.slotIndex)
          ? ''
          : rawDispName;
        const shouldCloseOpen =
          !dispName ||
          !openEntry?.productName ||
          openEntry.productName.toLowerCase() === dispName.toLowerCase();
        if (openEntry && shouldCloseOpen) {
          openEntry.endDate = rec.date;
          openEntry = null;
        }
        if (shouldCloseOpen) {
          hadReset = true;
        }
        continue;
      }

      const rawName = normalizeProductName(log.productName || '');
      const logName = isPlaceholderSlotProductName(rawName, machineId, slot.slotIndex)
        ? ''
        : rawName;
      const logPrice = Math.max(0, Math.round(Number(log.unitPrice) || 0));
      const isDirectInitial = log.type === 'initial' && !isAuditAdjustmentLog(log);

      if (!openEntry) {
        if (!logName && !normalizeProductName(slot.productName)) {
          hadReset = false;
          continue;
        }
        openEntry = {
          id: `log-hist-${rec.date}-${slot.slotIndex}-${entries.length}`,
          startDate: rec.date,
          productName: logName || normalizeProductName(slot.productName),
          unitPrice: logPrice || Math.max(0, Math.round(Number(slot.unitPrice) || 0)),
          parLevel: slot.parLevel,
        };
        entries.push(openEntry);
      } else if (
        isDirectInitial &&
        logName &&
        openEntry.productName &&
        logName.toLowerCase() !== openEntry.productName.toLowerCase()
      ) {
        if (openEntry.startDate < rec.date) {
          openEntry.endDate = rec.date;
          openEntry = {
            id: `log-hist-${rec.date}-${slot.slotIndex}-${entries.length}`,
            startDate: rec.date,
            productName: logName,
            unitPrice: logPrice || Math.max(0, Math.round(Number(slot.unitPrice) || 0)),
            parLevel: slot.parLevel,
          };
          entries.push(openEntry);
        } else {
          openEntry.productName = logName;
          if (logPrice > 0) openEntry.unitPrice = logPrice;
        }
      } else if (
        hadReset &&
        logName &&
        openEntry.productName &&
        logName.toLowerCase() !== openEntry.productName.toLowerCase()
      ) {
        openEntry.endDate = rec.date;
        openEntry = {
          id: `log-hist-${rec.date}-${slot.slotIndex}-${entries.length}`,
          startDate: rec.date,
          productName: logName,
          unitPrice: logPrice || Math.max(0, Math.round(Number(slot.unitPrice) || 0)),
          parLevel: slot.parLevel,
        };
        entries.push(openEntry);
      } else if (!openEntry.productName && logName) {
        openEntry.productName = logName;
        if (logPrice > 0 && openEntry.unitPrice <= 0) {
          openEntry.unitPrice = logPrice;
        }
      }

      hadReset = false;
    }
  }

  return entries.sort((a, b) => a.startDate.localeCompare(b.startDate));
}

export function syncSlotHistoryWithLogs(
  slot: MachineSlot,
  machineId: number,
  dailyRecords: Record<string, DailyRecord>
): SlotProductHistoryEntry[] {
  const existing = Array.isArray(slot.productHistory)
    ? [...slot.productHistory].sort((a, b) => a.startDate.localeCompare(b.startDate))
    : [];
  const logEntries = buildSlotHistoryFromLogs(slot, machineId, dailyRecords);

  if (logEntries.length === 0) {
    return existing;
  }

  const merged = logEntries.map((entry) => {
    const matched = existing.find(
      (ex) =>
        normalizeProductName(ex.productName).toLowerCase() ===
          entry.productName.toLowerCase() &&
        (ex.startDate === entry.startDate ||
          (ex.startDate <= entry.startDate && (!ex.endDate || entry.startDate < ex.endDate)))
    );
    const resolvedPar =
      matched?.parLevel !== undefined && Number(matched.parLevel) > 0
        ? Math.max(0, Math.round(Number(matched.parLevel) || 0))
        : Math.max(0, Math.round(Number(slot.parLevel) || 0));
    const resolvedAlias =
      matched?.slotAlias && matched.slotAlias.trim()
        ? matched.slotAlias.trim()
        : !entry.endDate &&
            slot.slotAlias &&
            slot.slotAlias.trim() &&
            normalizeProductName(slot.productName).toLowerCase() ===
              entry.productName.toLowerCase()
          ? slot.slotAlias.trim()
          : '';
    return {
      ...entry,
      parLevel: resolvedPar,
      ...(resolvedAlias ? { slotAlias: resolvedAlias } : {}),
    };
  });

  // Preserve an explicit 0-qty recall endDate from existing history ONLY when
  // no logs occurred on/after it AND chronological stock is actually 0.
  const lastMerged = merged[merged.length - 1];
  if (lastMerged && !lastMerged.endDate) {
    const matchingClosed = existing.find(
      (ex) =>
        Boolean(ex.endDate) &&
        ex.endDate! >= lastMerged.startDate &&
        normalizeProductName(ex.productName).toLowerCase() ===
          lastMerged.productName.toLowerCase()
    );
    if (matchingClosed?.endDate) {
      const hasLogOnOrAfterClose = Object.values(dailyRecords || {}).some(
        (rec) =>
          rec.date >= matchingClosed.endDate! &&
          (rec.supplyLogs || []).some(
            (l) =>
              l.machineId === machineId &&
              l.slotIndex === slot.slotIndex &&
              l.type !== 'recall' &&
              l.type !== 'return'
          )
      );
      const stockAtClose = computeSingleSlotProductStockAsOf(
        machineId,
        slot.slotIndex,
        lastMerged.productName,
        dailyRecords,
        matchingClosed.endDate
      );
      if (!hasLogOnOrAfterClose && stockAtClose <= 0) {
        lastMerged.endDate = matchingClosed.endDate;
      }
    }
  }

  return merged;
}

export function getSlotHistoryEntries(
  slot: MachineSlot,
  machineId: number,
  dailyRecords: Record<string, DailyRecord>
): SlotProductHistoryEntry[] {
  if (
    Array.isArray(slot.productHistory) &&
    (slot.productHistory.length > 0 || !slot.productName.trim())
  ) {
    return [...slot.productHistory].sort((a, b) =>
      a.startDate.localeCompare(b.startDate)
    );
  }

  const entries = buildSlotHistoryFromLogs(slot, machineId, dailyRecords);
  const hasOpenEntry = entries.some((e) => !e.endDate);
  const slotCleanName = normalizeProductName(slot.productName);
  if (slotCleanName && !hasOpenEntry) {
    const fallbackStart =
      entries.length > 0 ? entries[entries.length - 1].endDate || getTodayStr() : '2000-01-01';
    entries.push({
      id: `legacy-tail-${slot.slotIndex}-${entries.length}`,
      startDate: fallbackStart,
      productName: slotCleanName,
      unitPrice: Math.max(0, Math.round(Number(slot.unitPrice) || 0)),
      parLevel: slot.parLevel,
    });
  }

  return entries.sort((a, b) => a.startDate.localeCompare(b.startDate));
}

export function resolveSlotHistoryForDate(
  slot: MachineSlot,
  machineId: number,
  dailyRecords: Record<string, DailyRecord>,
  dateStr: string
): {
  entry: SlotProductHistoryEntry | null;
  productName: string;
  unitPrice: number;
  parLevel: number;
  slotAlias: string;
  startDate: string;
  hasHistoryEntry: boolean;
} {
  const storedEntries = getSlotHistoryEntries(slot, machineId, dailyRecords);
  const storedMatching = storedEntries.filter(
    (e) => e.startDate <= dateStr && (!e.endDate || dateStr < e.endDate)
  );
  const storedActive =
    storedMatching.length > 0 ? storedMatching[storedMatching.length - 1] : null;

  const resolveParLevel = (
    productName: string,
    matchedStored?: SlotProductHistoryEntry | null
  ): number => {
    if (matchedStored && Number(matchedStored.parLevel) > 0) {
      return Math.max(0, Math.round(Number(matchedStored.parLevel) || 0));
    }
    const cleanKey = normalizeProductName(productName).toLowerCase();
    if (cleanKey) {
      for (let i = storedEntries.length - 1; i >= 0; i--) {
        const e = storedEntries[i];
        if (
          normalizeProductName(e.productName).toLowerCase() === cleanKey &&
          Number(e.parLevel) > 0
        ) {
          return Math.max(0, Math.round(Number(e.parLevel) || 0));
        }
      }
    }
    return Math.max(0, Math.round(Number(slot.parLevel) || 0));
  };

  const resolveSlotAlias = (
    productName: string,
    matchedStored?: SlotProductHistoryEntry | null
  ): string => {
    if (matchedStored) {
      return (matchedStored.slotAlias || '').trim();
    }
    const cleanKey = normalizeProductName(productName).toLowerCase();
    if (cleanKey) {
      for (let i = storedEntries.length - 1; i >= 0; i--) {
        const e = storedEntries[i];
        if (
          normalizeProductName(e.productName).toLowerCase() === cleanKey &&
          !e.endDate &&
          e.slotAlias &&
          e.slotAlias.trim()
        ) {
          return e.slotAlias.trim();
        }
      }
      if (
        slot.slotAlias &&
        slot.slotAlias.trim() &&
        normalizeProductName(slot.productName).toLowerCase() === cleanKey &&
        storedEntries.length === 0
      ) {
        return slot.slotAlias.trim();
      }
    }
    return '';
  };

  // 1. Highest priority: direct non-audit [초기] log recorded on `dateStr` (after last recall/return in chronological order)
  const dayLogs = sortSupplyLogsChronologically(dailyRecords?.[dateStr]?.supplyLogs ?? []);
  let lastResetIdx = -1;
  for (let i = dayLogs.length - 1; i >= 0; i--) {
    const l = dayLogs[i];
    if (
      l.machineId === machineId &&
      l.slotIndex === slot.slotIndex &&
      (l.type === 'recall' || l.type === 'return' || isLockerDispenseEmptyLog(l))
    ) {
      lastResetIdx = i;
      break;
    }
  }

  let directInitialLog: SupplyLogItem | null = null;
  for (let i = dayLogs.length - 1; i > lastResetIdx; i--) {
    const l = dayLogs[i];
    if (
      l.machineId === machineId &&
      l.slotIndex === slot.slotIndex &&
      l.type === 'initial' &&
      !isAuditAdjustmentLog(l) &&
      !l.isMixed
    ) {
      const cleanLogName = normalizeProductName(l.productName || '');
      if (cleanLogName && !isPlaceholderSlotProductName(cleanLogName, machineId, slot.slotIndex)) {
        directInitialLog = l;
        break;
      }
    }
  }

  if (directInitialLog) {
    const directName = normalizeProductName(directInitialLog.productName);
    const directPrice = Math.max(0, Math.round(Number(directInitialLog.unitPrice) || 0));
    const matchedStored =
      storedActive &&
      normalizeProductName(storedActive.productName).toLowerCase() === directName.toLowerCase()
        ? storedActive
        : storedMatching.find(
            (e) => normalizeProductName(e.productName).toLowerCase() === directName.toLowerCase()
          ) ?? null;

    return {
      entry: matchedStored,
      productName: directName,
      unitPrice:
        directPrice > 0
          ? directPrice
          : matchedStored
            ? Math.max(0, Math.round(Number(matchedStored.unitPrice) || 0))
            : 0,
      parLevel: resolveParLevel(directName, matchedStored),
      slotAlias: resolveSlotAlias(directName, matchedStored),
      startDate: matchedStored?.startDate || dateStr,
      hasHistoryEntry: true,
    };
  }

  // 2. Always derive live carryover from chronological logs on/before `dateStr`
  // so an empty/stale Firestore snapshot never wipes a slot that has remaining stock from D-1.
  const logEntries = buildSlotHistoryFromLogs(slot, machineId, dailyRecords);
  const logMatching = logEntries.filter(
    (e) => e.startDate <= dateStr && (!e.endDate || dateStr < e.endDate)
  );
  const logActive = logMatching.length > 0 ? logMatching[logMatching.length - 1] : null;

  if (logActive) {
    const matchedStored =
      storedActive &&
      normalizeProductName(storedActive.productName).toLowerCase() ===
        logActive.productName.toLowerCase()
        ? storedActive
        : storedMatching.find(
            (e) =>
              normalizeProductName(e.productName).toLowerCase() ===
              logActive.productName.toLowerCase()
          ) ?? null;

    return {
      entry: matchedStored,
      productName: logActive.productName,
      unitPrice:
        Math.max(0, Math.round(Number(logActive.unitPrice) || 0)) ||
        (matchedStored ? Math.max(0, Math.round(Number(matchedStored.unitPrice) || 0)) : 0),
      parLevel: resolveParLevel(logActive.productName, matchedStored),
      slotAlias: resolveSlotAlias(logActive.productName, matchedStored),
      startDate: logActive.startDate,
      hasHistoryEntry: true,
    };
  }

  // 3. Always cross-check the latest live non-mixed balance on or before `dateStr`
  // so that even if a stale recall/snapshot or missing history closed an entry earlier,
  // any slot with actual remaining stock (e.g. from D-1 [초기]/[보충]) still carries over 100%.
  const computeActiveLogFallback = (): {
    productName: string;
    unitPrice: number;
    startDate: string;
    balance: number;
  } | null => {
    const byProduct = new Map<string, number>();
    let activeKey = '';
    let activeName = '';
    let activeUnitPrice = 0;
    let activeStartDate = '';
    const sortedDates = Object.keys(dailyRecords || {})
      .filter((d) => d <= dateStr)
      .sort((a, b) => a.localeCompare(b));

    for (const d of sortedDates) {
      for (const log of sortSupplyLogsChronologically(dailyRecords[d]?.supplyLogs || [])) {
        if (log.machineId !== machineId || log.slotIndex !== slot.slotIndex) continue;
        if (log.isMixed) continue;
        const qty = Math.max(0, Math.round(Number(log.quantity) || 0));
        const rawName = normalizeProductName(log.productName || '');
        const isPlaceholder = isPlaceholderSlotProductName(rawName, machineId, slot.slotIndex);
        const cleanLogName = isPlaceholder ? '' : rawName;
        const nameKey = cleanLogName.toLowerCase();
        const unitPrice = Math.max(0, Math.round(Number(log.unitPrice) || 0));

        if (log.type === 'recall') {
          if (nameKey) byProduct.set(nameKey, 0);
          if (!nameKey || !activeKey || activeKey === nameKey) {
            if (activeKey) byProduct.set(activeKey, 0);
            activeKey = '';
            activeName = '';
            activeUnitPrice = 0;
            activeStartDate = '';
          }
        } else if (log.type === 'return' || log.type === 'dispense') {
          const prodKey = nameKey || activeKey;
          if (prodKey) {
            const nextBal = Math.max(0, (byProduct.get(prodKey) ?? 0) - qty);
            byProduct.set(prodKey, nextBal);
            if (
              (log.type === 'return' || isLockerDispenseEmptyLog(log)) &&
              prodKey === activeKey &&
              nextBal <= 0
            ) {
              activeKey = '';
              activeName = '';
              activeUnitPrice = 0;
              activeStartDate = '';
            }
          }
        } else {
          // 'initial' | 'supply' | undefined
          const prodKey = nameKey || activeKey;
          if (prodKey) {
            const prevBal = byProduct.get(prodKey) ?? 0;
            const nextBal = Math.max(0, prevBal + qty);
            byProduct.set(prodKey, nextBal);
            if (cleanLogName) {
              if (activeKey !== prodKey || !activeStartDate) {
                activeStartDate = d;
              }
              activeKey = prodKey;
              activeName = cleanLogName;
              if (unitPrice > 0) activeUnitPrice = unitPrice;
            }
          }
        }
      }
    }

    if (activeKey && activeName) {
      const bal = byProduct.get(activeKey) ?? 0;
      if (bal > 0) {
        return {
          productName: activeName,
          unitPrice: activeUnitPrice,
          startDate: activeStartDate || dateStr,
          balance: bal,
        };
      }
    }
    return null;
  };

  const liveFallback = computeActiveLogFallback();
  if (liveFallback) {
    const matchedStored =
      storedActive &&
      normalizeProductName(storedActive.productName).toLowerCase() ===
        liveFallback.productName.toLowerCase()
        ? storedActive
        : storedMatching.find(
            (e) =>
              normalizeProductName(e.productName).toLowerCase() ===
              liveFallback.productName.toLowerCase()
          ) ?? null;

    return {
      entry: matchedStored,
      productName: liveFallback.productName,
      unitPrice:
        liveFallback.unitPrice ||
        (matchedStored ? Math.max(0, Math.round(Number(matchedStored.unitPrice) || 0)) : 0),
      parLevel: resolveParLevel(liveFallback.productName, matchedStored),
      slotAlias: resolveSlotAlias(liveFallback.productName, matchedStored),
      startDate: liveFallback.startDate,
      hasHistoryEntry: true,
    };
  }

  // 4. If logs exist up to `dateStr` and explicitly ended in a recall (with 0 balance), keep slot empty
  const hasEndedInRecall =
    logEntries.length > 0 &&
    logEntries.every((e) => Boolean(e.endDate && e.endDate <= dateStr));
  if (hasEndedInRecall) {
    return {
      entry: null,
      productName: '',
      unitPrice: 0,
      parLevel: 0,
      slotAlias: '',
      startDate: '',
      hasHistoryEntry: false,
    };
  }

  // 5. Fallback for slots configured directly in machine settings without any daily logs yet
  if (storedActive) {
    return {
      entry: storedActive,
      productName: storedActive.productName,
      unitPrice: Math.max(0, Math.round(Number(storedActive.unitPrice) || 0)),
      parLevel: resolveParLevel(storedActive.productName, storedActive),
      slotAlias: resolveSlotAlias(storedActive.productName, storedActive),
      startDate: storedActive.startDate,
      hasHistoryEntry: true,
    };
  }

  return {
    entry: null,
    productName: '',
    unitPrice: 0,
    parLevel: 0,
    slotAlias: '',
    startDate: '',
    hasHistoryEntry: false,
  };
}

export function getPreviousDateStr(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) return dateStr;
  const dt = new Date(y, m - 1, d - 1);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(
    dt.getDate()
  ).padStart(2, '0')}`;
}

export interface UnifiedSlotCarryover {
  productName: string;
  unitPrice: number;
  parLevel: number;
  slotAlias: string;
  startDate: string;
  hasHistoryEntry: boolean;
  previousClosingStock: number;
  currentLogStock: number;
  hasDayLogs: boolean;
  isAutoHealedFromPrev: boolean;
}

/**
 * Single unified carryover resolver shared across 1종 · 4종 · 회전판 · 40칸 관물대:
 * - Ignores empty Firestore slot snapshots whenever logs exist on or before `dateStr`.
 * - Chronologically orders same-day [회수] before [초기] so the latest setup wins.
 * - Flags slots that were auto-healed from D-1 because the stored snapshot was blank/0.
 */
export function getUnifiedSlotCarryoverForDate(
  slot: MachineSlot,
  machineId: number,
  dailyRecords: Record<string, DailyRecord>,
  dateStr: string,
  stockMapAsOfDate: Map<string, BranchSlotStockState>,
  stockMapPrevDate: Map<string, BranchSlotStockState>
): UnifiedSlotCarryover {
  const resolved = resolveSlotHistoryForDate(slot, machineId, dailyRecords, dateStr);
  const slotKey = `${machineId}::${slot.slotIndex}`;
  const prevEntry = stockMapPrevDate.get(slotKey);
  const dayLogs = sortSupplyLogsChronologically(dailyRecords?.[dateStr]?.supplyLogs ?? []);
  const slotPrimaryDayLogs = dayLogs.filter(
    (l) => l.machineId === machineId && l.slotIndex === slot.slotIndex && !l.isMixed
  );
  const hasDayLogs = slotPrimaryDayLogs.length > 0;
  const recalledOnDate = slotPrimaryDayLogs.some(
    (l) => l.type === 'recall' || isLockerDispenseEmptyLog(l)
  );
  const lastPrimaryRecallIdx = (() => {
    for (let i = slotPrimaryDayLogs.length - 1; i >= 0; i--) {
      if (
        slotPrimaryDayLogs[i].type === 'recall' ||
        isLockerDispenseEmptyLog(slotPrimaryDayLogs[i])
      ) {
        return i;
      }
    }
    return -1;
  })();
  const hasPrimarySetupAfterRecall =
    lastPrimaryRecallIdx >= 0 &&
    slotPrimaryDayLogs
      .slice(lastPrimaryRecallIdx + 1)
      .some((l) => l.type === 'initial' || l.type === 'supply' || !l.type);

  // If resolveSlotHistoryForDate returned blank but D-1 strictly had balance > 0
  // and no recall cleared it on `dateStr`, unconditionally inherit D-1's closing state.
  let cleanName = normalizeProductName(resolved.productName);
  let effectiveUnitPrice = resolved.unitPrice;
  let effectiveStartDate = resolved.startDate;
  let hasHistoryEntry = resolved.hasHistoryEntry;
  if (
    !cleanName &&
    prevEntry &&
    prevEntry.balance > 0 &&
    prevEntry.activeProductName &&
    (!recalledOnDate || hasPrimarySetupAfterRecall)
  ) {
    cleanName = normalizeProductName(prevEntry.activeProductName);
    effectiveUnitPrice = prevEntry.activeUnitPrice || effectiveUnitPrice;
    effectiveStartDate = getPreviousDateStr(dateStr);
    hasHistoryEntry = true;
  }

  const previousClosingStock = cleanName
    ? getSlotStockFromLogs(stockMapPrevDate, machineId, slot.slotIndex, cleanName)
    : 0;
  const currentLogStock = cleanName
    ? getSlotStockFromLogs(stockMapAsOfDate, machineId, slot.slotIndex, cleanName)
    : 0;

  // Detect stale/blank stored slot snapshot while previous day had live carried-over stock
  const storedName = normalizeProductName(slot.productName || '');
  const storedQty = Math.max(0, Math.round(Number(slot.quantity) || 0));
  const storedHistoryCoversDate =
    Array.isArray(slot.productHistory) &&
    slot.productHistory.some(
      (h) =>
        h.startDate <= dateStr &&
        (!h.endDate || dateStr < h.endDate) &&
        normalizeProductName(h.productName).toLowerCase() === cleanName.toLowerCase()
    );
  const hasLaterHistoryEnd =
    Array.isArray(slot.productHistory) &&
    slot.productHistory.some(
      (h) =>
        h.startDate <= dateStr &&
        Boolean(h.endDate) &&
        (h.endDate as string) > dateStr &&
        normalizeProductName(h.productName).toLowerCase() === cleanName.toLowerCase()
    );
  const isStoredBlankOrStale =
    !hasLaterHistoryEnd &&
    (!storedName ||
      storedQty <= 0 ||
      storedName.toLowerCase() !== cleanName.toLowerCase() ||
      (Array.isArray(slot.productHistory) && !storedHistoryCoversDate));

  const isAutoHealedFromPrev =
    Boolean(cleanName) &&
    (!hasDayLogs || (!resolved.productName.trim() && previousClosingStock > 0)) &&
    effectiveStartDate < dateStr &&
    previousClosingStock > 0 &&
    isStoredBlankOrStale &&
    (!recalledOnDate || hasPrimarySetupAfterRecall);

  return {
    productName: cleanName,
    unitPrice: effectiveUnitPrice,
    parLevel: resolved.parLevel > 0 ? resolved.parLevel : Math.max(0, Math.round(Number(slot.parLevel) || 0)),
    slotAlias: resolved.slotAlias,
    startDate: effectiveStartDate,
    hasHistoryEntry,
    previousClosingStock,
    currentLogStock,
    hasDayLogs,
    isAutoHealedFromPrev,
  };
}

export interface AutoHealedCarryoverSlot {
  machineId: number;
  machineName: string;
  slotIndex: number;
  productName: string;
  qty: number;
  label: string;
}

export function detectAutoHealedCarryoverSlots(
  branch: StoreBranch,
  dateStr: string
): AutoHealedCarryoverSlot[] {
  const prevDateStr = getPreviousDateStr(dateStr);
  const stockMapAsOfDate = computeBranchSlotStockMap(branch, dateStr);
  const stockMapPrevDate = computeBranchSlotStockMap(branch, prevDateStr);
  const healed: AutoHealedCarryoverSlot[] = [];

  for (const m of branch.machines) {
    if (!m.active) continue;
    for (const s of m.slots) {
      const info = getUnifiedSlotCarryoverForDate(
        s,
        m.id,
        branch.dailyRecords,
        dateStr,
        stockMapAsOfDate,
        stockMapPrevDate
      );
      if (info.isAutoHealedFromPrev) {
        healed.push({
          machineId: m.id,
          machineName: formatMachineLabel(m),
          slotIndex: s.slotIndex,
          productName: info.productName,
          qty: info.previousClosingStock,
          label: `${m.id}번-${s.slotIndex}칸`,
        });
      }

      // Also verify mixed-product carryovers on 1종/4종 machines
      if (m.type === 'single' || m.type === 'quad') {
        const prevMixed = getSlotMixedProductsForDate(
          m.id,
          s.slotIndex,
          branch.dailyRecords,
          prevDateStr,
          info.productName,
          stockMapPrevDate
        );
        const dayMixedLogs = (branch.dailyRecords?.[dateStr]?.supplyLogs ?? []).filter(
          (l) => l.machineId === m.id && l.slotIndex === s.slotIndex && Boolean(l.isMixed)
        );
        const currentMixedSet = new Set(
          getSlotMixedProductsForDate(
            m.id,
            s.slotIndex,
            branch.dailyRecords,
            dateStr,
            info.productName,
            stockMapAsOfDate
          ).map((mp) => normalizeProductName(mp.productName).toLowerCase())
        );
        for (const mp of prevMixed) {
          const mpKey = normalizeProductName(mp.productName).toLowerCase();
          const prevQty = getSlotStockFromLogs(stockMapPrevDate, m.id, s.slotIndex, mp.productName);
          const recalledToday = dayMixedLogs.some(
            (l) =>
              l.type === 'recall' &&
              normalizeProductName(l.productName).toLowerCase() === mpKey
          );
          if (prevQty > 0 && !recalledToday && !currentMixedSet.has(mpKey)) {
            healed.push({
              machineId: m.id,
              machineName: formatMachineLabel(m),
              slotIndex: s.slotIndex,
              productName: `${mp.productName} (혼합)`,
              qty: prevQty,
              label: `${m.id}번-${s.slotIndex}칸(혼합)`,
            });
          }
        }
      }
    }
  }

  return healed.sort((a, b) =>
    a.machineId !== b.machineId ? a.machineId - b.machineId : a.slotIndex - b.slotIndex
  );
}

export function getLatestOpenHistoryEntry(
  entries: SlotProductHistoryEntry[]
): SlotProductHistoryEntry | null {
  const open = entries.filter((e) => !e.endDate);
  if (open.length === 0) return null;
  return open[open.length - 1];
}

export interface BranchSlotStockState {
  balance: number;
  activeProductKey: string;
  activeProductName: string;
  activeUnitPrice: number;
  resetOccurred: boolean;
  byProduct: Record<string, number>;
}

/**
 * Deterministically reconstructs each machine slot's remaining stock from
 * chronological dailyRecords logs (initial + supply - dispense - return/recall),
 * tracking per-product balances so stale/other-product counts never bleed into a slot.
 * When `asOfDate` (YYYY-MM-DD) is provided, only logs on or before `asOfDate` are included.
 */
export function computeBranchSlotStockMap(
  branch: StoreBranch,
  asOfDate?: string
): Map<string, BranchSlotStockState> {
  const slotMap = new Map<string, BranchSlotStockState>();
  const sortedRecords = Object.values(branch.dailyRecords || {})
    .filter((rec) => !asOfDate || rec.date <= asOfDate)
    .sort((a, b) => a.date.localeCompare(b.date));

  for (const rec of sortedRecords) {
    for (const log of sortSupplyLogsChronologically(rec.supplyLogs || [])) {
      const slotKey = `${log.machineId}::${log.slotIndex}`;
      const qty = Math.max(0, Math.round(Number(log.quantity) || 0));
      const cleanName = normalizeProductName(log.productName || '');
      const nameKey = cleanName.toLowerCase();
      const unitPrice = Math.max(0, Math.round(Number(log.unitPrice) || 0));

      const entry: BranchSlotStockState = slotMap.get(slotKey) ?? {
        balance: 0,
        activeProductKey: '',
        activeProductName: '',
        activeUnitPrice: 0,
        resetOccurred: false,
        byProduct: {},
      };

      if (log.type === 'recall') {
        const isPlaceholder = isPlaceholderSlotProductName(
          cleanName,
          log.machineId,
          log.slotIndex
        );
        if (nameKey && !isPlaceholder) {
          entry.byProduct[nameKey] = 0;
        }
        if (log.isMixed) {
          // Mixed-item recall only zeroes out that specific mixed product
          slotMap.set(slotKey, entry);
          continue;
        }
        const shouldClearActive =
          isPlaceholder ||
          !nameKey ||
          !entry.activeProductKey ||
          entry.activeProductKey === nameKey;
        if (shouldClearActive) {
          if (entry.activeProductKey) entry.byProduct[entry.activeProductKey] = 0;
          entry.balance = 0;
          entry.activeProductKey = '';
          entry.activeProductName = '';
          entry.activeUnitPrice = 0;
          entry.resetOccurred = true;
        }
      } else if (log.type === 'return') {
        const prodKey = nameKey || entry.activeProductKey;
        if (prodKey) {
          entry.byProduct[prodKey] = Math.max(0, (entry.byProduct[prodKey] ?? 0) - qty);
        }
        if (!log.isMixed) {
          entry.balance = Math.max(0, entry.balance - qty);
          entry.resetOccurred = true;
          if (entry.balance <= 0) {
            entry.balance = 0;
            entry.activeProductKey = '';
            entry.activeProductName = '';
            entry.activeUnitPrice = 0;
          }
        }
      } else if (log.type === 'dispense') {
        const prodKey = nameKey || entry.activeProductKey;
        if (prodKey) {
          entry.byProduct[prodKey] = Math.max(0, (entry.byProduct[prodKey] ?? 0) - qty);
        }
        if (!log.isMixed) {
          entry.balance = Math.max(0, entry.balance - qty);
          if (isLockerDispenseEmptyLog(log) && entry.balance <= 0) {
            entry.balance = 0;
            entry.activeProductKey = '';
            entry.activeProductName = '';
            entry.activeUnitPrice = 0;
            entry.resetOccurred = true;
          }
        }
      } else {
        // 'initial' | 'supply' | undefined
        const prodKey = nameKey || entry.activeProductKey;
        if (prodKey) {
          entry.byProduct[prodKey] = Math.max(0, (entry.byProduct[prodKey] ?? 0) + qty);
          if (!log.isMixed) {
            entry.balance = entry.byProduct[prodKey];
          }
        } else if (!log.isMixed) {
          if (entry.resetOccurred && entry.balance <= 0) {
            entry.balance = qty;
          } else {
            entry.balance += qty;
          }
        }
        if (!log.isMixed) {
          entry.resetOccurred = false;
        }
        if (cleanName && !log.isMixed) {
          entry.activeProductKey = nameKey;
          entry.activeProductName = cleanName;
        }
        if (unitPrice > 0 && !log.isMixed) {
          entry.activeUnitPrice = unitPrice;
        }
      }

      slotMap.set(slotKey, entry);
    }
  }

  return slotMap;
}

/**
 * Single source of truth for a slot's current machine stock, matching the exact
 * log-based calculation used by [제품별 보관 재고 · 기계 투입 재고 현황].
 */
export function getSlotStockFromLogs(
  slotMap: Map<string, BranchSlotStockState>,
  machineId: number,
  slotIndex: number,
  productName: string
): number {
  const cleanKey = normalizeProductName(productName).toLowerCase();
  if (!cleanKey) return 0;
  const entry = slotMap.get(`${machineId}::${slotIndex}`);
  if (!entry) return 0;
  if (Object.prototype.hasOwnProperty.call(entry.byProduct, cleanKey)) {
    return Math.max(0, entry.byProduct[cleanKey] ?? 0);
  }
  return 0;
}

/**
 * Returns ordered distinct mixed (secondary) product names active in a 1종/4종 slot on `dateStr`.
 * Includes any product tagged `isMixed: true` that either has remaining stock on `dateStr`
 * (carried over from D-1 or set up on D) or has non-recall logs on `dateStr`.
 */
export function getSlotMixedProductsForDate(
  machineId: number,
  slotIndex: number,
  dailyRecords: Record<string, DailyRecord>,
  dateStr: string,
  primaryProductName: string,
  stockMapAsOfDate: Map<string, BranchSlotStockState>
): Array<{ productName: string; unitPrice: number }> {
  const primaryKey = normalizeProductName(primaryProductName).toLowerCase();
  const seen = new Map<string, { productName: string; unitPrice: number; hasDayLog: boolean; recalledOnDate: boolean }>();

  const sortedDates = Object.keys(dailyRecords || {})
    .filter((d) => d <= dateStr)
    .sort((a, b) => a.localeCompare(b));

  for (const d of sortedDates) {
    const logs = sortSupplyLogsChronologically(dailyRecords[d]?.supplyLogs || []);
    for (const log of logs) {
      if (log.machineId !== machineId || log.slotIndex !== slotIndex) continue;
      if (!log.isMixed) continue;
      const clean = normalizeProductName(log.productName || '');
      if (!clean || isPlaceholderSlotProductName(clean, machineId, slotIndex)) continue;
      const key = clean.toLowerCase();
      if (primaryKey && key === primaryKey) continue;
      const unitPrice = Math.max(0, Math.round(Number(log.unitPrice) || 0));
      const existing = seen.get(key) ?? {
        productName: clean,
        unitPrice,
        hasDayLog: false,
        recalledOnDate: false,
      };
      if (unitPrice > 0) existing.unitPrice = unitPrice;
      existing.productName = clean;
      if (log.type === 'recall') {
        if (d === dateStr) existing.recalledOnDate = true;
      } else if (log.type !== 'return') {
        if (d === dateStr) {
          existing.hasDayLog = true;
          existing.recalledOnDate = false;
        }
      }
      seen.set(key, existing);
    }
  }

  const result: Array<{ productName: string; unitPrice: number }> = [];
  for (const [key, info] of seen.entries()) {
    const qty = getSlotStockFromLogs(stockMapAsOfDate, machineId, slotIndex, key);
    if ((qty > 0 && !info.recalledOnDate) || info.hasDayLog) {
      result.push({ productName: info.productName, unitPrice: info.unitPrice });
    }
  }
  return result;
}

export const LOW_WAREHOUSE_STOCK_THRESHOLD = 5;

export type WarehouseStockAlertStatus = 'negative' | 'empty' | 'low' | 'normal';

export interface WarehouseStockAlert {
  status: WarehouseStockAlertStatus;
  isLow: boolean;
  label: string | null;
}

/**
 * Single source of truth for warehouse low-stock badge & filter classification.
 * Derived strictly from live `warehouseQty` only — never fixed by slot history
 * (e.g., locker slot 18-5) or locker-pool flags.
 */
export function getWarehouseStockAlert(warehouseQty: number): WarehouseStockAlert {
  const qty = Math.round(Number(warehouseQty) || 0);
  if (qty < 0) {
    return { status: 'negative', isLow: true, label: null };
  }
  if (qty === 0) {
    return { status: 'empty', isLow: true, label: '보관 소진' };
  }
  if (qty < LOW_WAREHOUSE_STOCK_THRESHOLD) {
    return { status: 'low', isLow: true, label: '보관 부족' };
  }
  return { status: 'normal', isLow: false, label: null };
}

/**
 * Computes per-product inventory strictly enforcing the accounting identity:
 * - 보관 재고(공용 창고) = 누적 사입 - 전 매장 순투입(초기 + 보충 - 회수/반납)
 * - 각 매장 기계내재고 = 해당 매장 슬롯들의 (초기 + 보충 - 배출 - 회수/반납) 합계
 * - 총 합계 재고 = 보관 재고 + 전 매장 기계내재고 합계 (= 누적 사입 - 누적 배출)
 */
export function computeInventorySummaries(state: AppState): {
  products: ProductInventorySummary[];
  stores: Array<{ id: string; name: string }>;
  totals: {
    totalPurchasedQty: number;
    totalPurchasedAmount: number;
    totalDispensedQty: number;
    warehouseQty: number;
    warehouseAmount: number;
    machineQty: number;
    machineAmount: number;
    machineQtyByStore: Record<string, StoreMachineStockSummary>;
    combinedQty: number;
    combinedAmount: number;
  };
} {
  interface Accumulator {
    displayName: string;
    totalPurchasedQty: number;
    totalPurchasedAmount: number;
    latestUnitPrice: number;
    latestDate: string;
    totalSuppliedQty: number;
    totalDispensedQty: number;
    storeMachineQty: Record<string, number>;
    isLockerPool: boolean;
  }

  const allStores = getAllStores(state);
  const storeList = allStores.map((b) => ({ id: b.id, name: b.name }));
  const map = new Map<string, Accumulator>();

  const ensure = (rawName: string): Accumulator => {
    const clean = normalizeProductName(rawName);
    const key = clean.toLowerCase();
    let item = map.get(key);
    if (!item) {
      item = {
        displayName: clean,
        totalPurchasedQty: 0,
        totalPurchasedAmount: 0,
        latestUnitPrice: 0,
        latestDate: '',
        totalSuppliedQty: 0,
        totalDispensedQty: 0,
        storeMachineQty: {},
        isLockerPool: false,
      };
      map.set(key, item);
    }
    return item;
  };

  // 1. Shared Warehouse Purchases (VAT-inclusive 실지출 기준)
  const sortedPurchases = [...state.purchases].sort(
    (a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt)
  );
  for (const p of sortedPurchases) {
    if (!p.productName.trim()) continue;
    const acc = ensure(p.productName);
    const resolved = resolvePurchaseAmounts(p);
    acc.totalPurchasedQty += resolved.quantity;
    acc.totalPurchasedAmount += resolved.totalAmount;
    acc.latestUnitPrice = resolved.unitPrice || acc.latestUnitPrice;
    acc.latestDate = p.date;
    if (p.isLockerPool === true) {
      acc.isLockerPool = true;
    }
  }

  // 2. Daily supply / dispense / return / recall logs across ALL stores
  for (const branch of allStores) {
    for (const rec of Object.values(branch.dailyRecords || {})) {
      for (const log of rec.supplyLogs || []) {
        if (!log.productName.trim()) continue;
        const acc = ensure(log.productName);
        const qty = Math.max(0, Math.round(Number(log.quantity) || 0));
        if (log.type === 'dispense') {
          acc.totalDispensedQty += qty;
          acc.storeMachineQty[branch.id] =
            (acc.storeMachineQty[branch.id] ?? 0) - qty;
        } else if (log.type === 'return' || log.type === 'recall') {
          acc.totalSuppliedQty -= qty;
          acc.storeMachineQty[branch.id] =
            (acc.storeMachineQty[branch.id] ?? 0) - qty;
        } else {
          // 'initial' | 'supply' | undefined
          acc.totalSuppliedQty += qty;
          acc.storeMachineQty[branch.id] =
            (acc.storeMachineQty[branch.id] ?? 0) + qty;
        }
        if (acc.latestUnitPrice === 0 && log.unitPrice > 0) {
          acc.latestUnitPrice = log.unitPrice;
        }
      }
    }
  }

  // 3. Fallback unit price lookup from machine slots across all stores (never alters logged stock counts)
  for (const branch of allStores) {
    for (const m of branch.machines) {
      for (const slot of m.slots) {
        if (!slot.productName.trim()) continue;
        const acc = ensure(slot.productName);
        if (acc.latestUnitPrice === 0 && slot.unitPrice > 0) {
          acc.latestUnitPrice = slot.unitPrice;
        }
      }
    }
  }

  const products: ProductInventorySummary[] = [];
  let totalPurchasedQty = 0;
  let totalPurchasedAmount = 0;
  let totalDispensedQty = 0;
  let warehouseQtyTotal = 0;
  let warehouseAmountTotal = 0;
  let machineQtyTotal = 0;
  let machineAmountTotal = 0;
  const totalsByStore: Record<string, StoreMachineStockSummary> = {};
  for (const st of storeList) {
    totalsByStore[st.id] = {
      storeId: st.id,
      storeName: st.name,
      qty: 0,
      amount: 0,
    };
  }

  // 4. Build per-store, per-product active slot locations from chronological logs (qty >= 1 only)
  const storeProductLocations = new Map<string, Map<string, SlotStockLocation[]>>();
  for (const branch of allStores) {
    const slotMap = computeBranchSlotStockMap(branch);
    const prodLocMap = new Map<string, SlotStockLocation[]>();
    for (const [slotKey, entry] of slotMap.entries()) {
      const [machineIdStr, slotIndexStr] = slotKey.split('::');
      const machineId = Number(machineIdStr);
      const slotIndex = Number(slotIndexStr);
      if (!Number.isFinite(machineId) || !Number.isFinite(slotIndex)) continue;
      for (const [prodKey, rawQty] of Object.entries(entry.byProduct)) {
        const qty = Math.max(0, Math.round(Number(rawQty) || 0));
        if (qty < 1) continue;
        const list = prodLocMap.get(prodKey) ?? [];
        list.push({
          machineId,
          slotIndex,
          qty,
          label: `${machineId}-${slotIndex}`,
        });
        prodLocMap.set(prodKey, list);
      }
    }
    for (const list of prodLocMap.values()) {
      list.sort((a, b) => a.machineId - b.machineId || a.slotIndex - b.slotIndex);
    }
    storeProductLocations.set(branch.id, prodLocMap);
  }

  for (const acc of map.values()) {
    const avgUnitPrice =
      acc.totalPurchasedQty > 0
        ? Math.round(acc.totalPurchasedAmount / acc.totalPurchasedQty)
        : acc.latestUnitPrice;
    const valuationPrice = acc.isLockerPool
      ? avgUnitPrice > 0
        ? avgUnitPrice
        : acc.latestUnitPrice
      : acc.latestUnitPrice > 0
        ? acc.latestUnitPrice
        : avgUnitPrice;

    const warehouseQty = acc.totalPurchasedQty - acc.totalSuppliedQty;
    const warehouseAmount = warehouseQty * valuationPrice;

    const machineQtyByStore: Record<string, StoreMachineStockSummary> = {};
    let machineQty = 0;
    let machineAmount = 0;
    const accKey = acc.displayName.toLowerCase();
    for (const st of storeList) {
      const storeQty = acc.storeMachineQty[st.id] ?? 0;
      const storeAmount = storeQty * valuationPrice;
      const locations =
        storeQty > 0
          ? (storeProductLocations.get(st.id)?.get(accKey) ?? [])
          : [];
      machineQtyByStore[st.id] = {
        storeId: st.id,
        storeName: st.name,
        qty: storeQty,
        amount: storeAmount,
        locations,
      };
      machineQty += storeQty;
      machineAmount += storeAmount;
      totalsByStore[st.id].qty += storeQty;
      totalsByStore[st.id].amount += storeAmount;
    }

    const combinedQty = warehouseQty + machineQty;
    const combinedAmount = warehouseAmount + machineAmount;

    totalPurchasedQty += acc.totalPurchasedQty;
    totalPurchasedAmount += acc.totalPurchasedAmount;
    totalDispensedQty += acc.totalDispensedQty;
    warehouseQtyTotal += warehouseQty;
    warehouseAmountTotal += warehouseAmount;
    machineQtyTotal += machineQty;
    machineAmountTotal += machineAmount;

    products.push({
      productName: acc.displayName,
      latestUnitPrice: valuationPrice,
      avgUnitPrice,
      totalPurchasedQty: acc.totalPurchasedQty,
      totalPurchasedAmount: acc.totalPurchasedAmount,
      totalSuppliedQty: acc.totalSuppliedQty,
      totalDispensedQty: acc.totalDispensedQty,
      warehouseQty,
      warehouseAmount,
      machineQty,
      machineAmount,
      machineQtyByStore,
      combinedQty,
      combinedAmount,
      lastPurchaseDate: acc.latestDate,
      isLockerPool: acc.isLockerPool,
    });
  }

  products.sort(
    (a, b) =>
      b.combinedAmount - a.combinedAmount ||
      a.productName.localeCompare(b.productName, 'ko')
  );

  return {
    products,
    stores: storeList,
    totals: {
      totalPurchasedQty,
      totalPurchasedAmount,
      totalDispensedQty,
      warehouseQty: warehouseQtyTotal,
      warehouseAmount: warehouseAmountTotal,
      machineQty: machineQtyTotal,
      machineAmount: machineAmountTotal,
      machineQtyByStore: totalsByStore,
      combinedQty: warehouseQtyTotal + machineQtyTotal,
      combinedAmount: warehouseAmountTotal + machineAmountTotal,
    },
  };
}

export function computeMachineAnalytics(
  yearMonth: string,
  state: AppState
): MachineAnalytics[] {
  const monthRecords = Object.values(state.dailyRecords).filter((r) =>
    r.date.startsWith(yearMonth)
  );

  return state.machines.map((machine) => {
    let monthRevenue = 0;
    let monthSupplyAmount = 0;
    let monthSupplyQty = 0;

    for (const rec of monthRecords) {
      monthRevenue += Number(rec.machineRevenues[machine.id]) || 0;
      for (const log of rec.supplyLogs) {
        if (
          log.machineId === machine.id &&
          log.type !== 'initial' &&
          log.type !== 'dispense' &&
          log.type !== 'recall'
        ) {
          const sign = log.type === 'return' ? -1 : 1;
          monthSupplyAmount += sign * (Number(log.totalAmount) || 0);
          monthSupplyQty += sign * (Number(log.quantity) || 0);
        }
      }
    }

    const monthProfit = monthRevenue - monthSupplyAmount;
    const profitMarginPct = monthRevenue > 0 ? (monthProfit / monthRevenue) * 100 : 0;
    const stock = computeMachineStockTotals(machine);

    let lowSlotCount = 0;
    if (machine.active) {
      for (const slot of machine.slots) {
        if (slot.productName.trim() && slot.quantity < slot.parLevel) {
          lowSlotCount += 1;
        }
      }
    }

    return {
      machineId: machine.id,
      name: machine.name,
      active: machine.active,
      type: machine.type,
      monthRevenue,
      monthSupplyAmount,
      monthSupplyQty,
      monthProfit,
      profitMarginPct,
      currentStockQty: stock.totalQty,
      currentStockAmount: stock.totalAmount,
      lowSlotCount,
    };
  });
}

export function computeMachineProfitability(
  state: AppState,
  yearMonth?: string
): MachineProfitabilityItem[] {
  const targetRecords = Object.values(state.dailyRecords).filter((r) =>
    yearMonth ? r.date.startsWith(yearMonth) : true
  );

  const items: MachineProfitabilityItem[] = state.machines.map((machine) => {
    let totalRevenue = 0;
    let totalSupplyCost = 0;
    let totalSupplyQty = 0;
    let activeDaysCount = 0;

    for (const rec of targetRecords) {
      const dayRev = Number(rec.machineRevenues[machine.id]) || 0;
      let dayCost = 0;
      let dayQty = 0;
      for (const log of rec.supplyLogs) {
        if (
          log.machineId === machine.id &&
          log.type !== 'initial' &&
          log.type !== 'dispense' &&
          log.type !== 'recall'
        ) {
          const sign = log.type === 'return' ? -1 : 1;
          dayCost += sign * (Number(log.totalAmount) || 0);
          dayQty += sign * (Number(log.quantity) || 0);
        }
      }
      if (dayRev > 0 || dayCost > 0 || dayQty > 0) {
        activeDaysCount += 1;
      }
      totalRevenue += dayRev;
      totalSupplyCost += dayCost;
      totalSupplyQty += dayQty;
    }

    const netProfit = totalRevenue - totalSupplyCost;
    const costRatioPct = totalRevenue > 0 ? (totalSupplyCost / totalRevenue) * 100 : 0;
    const profitMarginPct = totalRevenue > 0 ? (netProfit / totalRevenue) * 100 : 0;
    const roiPct = totalSupplyCost > 0 ? (netProfit / totalSupplyCost) * 100 : 0;
    const stock = computeMachineStockTotals(machine);

    return {
      rank: 0,
      machineId: machine.id,
      name: machine.name,
      active: machine.active,
      type: machine.type,
      totalRevenue,
      totalSupplyCost,
      totalSupplyQty,
      netProfit,
      costRatioPct,
      profitMarginPct,
      roiPct,
      currentStockQty: stock.totalQty,
      currentStockAmount: stock.totalAmount,
      activeDaysCount,
    };
  });

  items.sort(
    (a, b) =>
      b.netProfit - a.netProfit ||
      b.profitMarginPct - a.profitMarginPct ||
      b.totalRevenue - a.totalRevenue ||
      a.machineId - b.machineId
  );

  return items.map((item, idx) => ({
    ...item,
    rank: idx + 1,
  }));
}

export function computeReplenishmentAlerts(state: AppState): ReplenishmentAlert[] {
  const { products } = computeInventorySummaries(state);
  const warehouseMap = new Map<string, ProductInventorySummary>();
  for (const p of products) {
    warehouseMap.set(p.productName.toLowerCase(), p);
  }

  const alerts: ReplenishmentAlert[] = [];
  for (const m of state.machines) {
    if (!m.active) continue;
    for (const slot of m.slots) {
      const cleanName = normalizeProductName(slot.productName);
      if (!cleanName) continue;
      if (slot.quantity < slot.parLevel) {
        const inv = warehouseMap.get(cleanName.toLowerCase());
        const unitPrice = slot.unitPrice > 0 ? slot.unitPrice : inv?.latestUnitPrice ?? 0;
        alerts.push({
          machineId: m.id,
          machineName: m.name,
          machineType: m.type,
          slotIndex: slot.slotIndex,
          productName: cleanName,
          currentQty: slot.quantity,
          parLevel: slot.parLevel,
          deficit: slot.parLevel - slot.quantity,
          warehouseAvailable: inv?.warehouseQty ?? 0,
          unitPrice,
        });
      }
    }
  }

  alerts.sort((a, b) => b.deficit - a.deficit || a.machineId - b.machineId);
  return alerts;
}

export function exportMonthlyCSV(yearMonth: string, state: AppState) {
  const { daySummaries } = computeMonthSummary(yearMonth, state);
  const rows = [
    [
      '날짜',
      '매출액(원)',
      '당일 원가(보충)(원)',
      '수익금(원)',
      '사입액(원)',
      '보충수량(개)',
      '배출수량(개)',
      '초기세팅(원)',
    ].join(','),
  ];

  const dates = Object.keys(daySummaries).sort();
  for (const date of dates) {
    const s = daySummaries[date];
    rows.push(
      [
        s.date,
        s.revenue,
        s.supplyAmount,
        s.profit,
        s.purchaseAmount,
        s.supplyCount,
        s.dispenseCount,
        s.initialAmount,
      ].join(',')
    );
  }

  const csvContent = '\uFEFF' + rows.join('\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `크레인노트_${yearMonth}_월별장부.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
