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
  StoreBranch,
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

export type SlotBaselineState = 'empty' | 'unset' | 'dispensed' | 'same' | 'excess';

export interface SlotBaselineStatus {
  state: SlotBaselineState;
  currentQty: number;
  baselineQty: number;
  diff: number;
  badgeText: string;
}

export function isBaselineTargetMachineType(type?: MachineType): boolean {
  return type === 'single' || type === 'quad';
}

export function getSlotBaselineStatus(
  quantity: number,
  parLevel: number,
  hasProduct = true
): SlotBaselineStatus {
  const currentQty = Math.max(0, Math.round(Number(quantity) || 0));
  const baselineQty = Math.max(0, Math.round(Number(parLevel) || 0));
  const diff = currentQty - baselineQty;

  if (!hasProduct && currentQty === 0) {
    return {
      state: 'empty',
      currentQty,
      baselineQty,
      diff,
      badgeText: baselineQty > 0 ? `빈 칸 · 기준 ${formatNumber(baselineQty)}개` : '빈 칸',
    };
  }

  if (baselineQty <= 0) {
    return {
      state: 'unset',
      currentQty,
      baselineQty,
      diff,
      badgeText: '기준 미설정',
    };
  }

  if (diff < 0) {
    return {
      state: 'dispensed',
      currentQty,
      baselineQty,
      diff,
      badgeText: `출고 발생 (${diff})`,
    };
  }

  if (diff === 0) {
    return {
      state: 'same',
      currentQty,
      baselineQty,
      diff: 0,
      badgeText: '기준 동일 (변동 없음)',
    };
  }

  return {
    state: 'excess',
    currentQty,
    baselineQty,
    diff,
    badgeText: `기준 초과 (+${diff})`,
  };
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

/**
 * Finds the VAT-inclusive unit price for a given product name from the shared warehouse purchase records.
 * Prioritizes the most recent purchase date's unit price.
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
    for (const log of record.supplyLogs) {
      if (log.type === 'dispense') continue;
      if (log.type === 'initial') {
        initialAmount += Number(log.totalAmount) || 0;
        initialCount += Number(log.quantity) || 0;
      } else {
        const sign = log.type === 'return' ? -1 : 1;
        supplyAmount += sign * (Number(log.totalAmount) || 0);
        supplyCount += sign * (Number(log.quantity) || 0);
      }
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
    if (p.date === date) {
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

export function computeAllTimeCashflow(state: AppState) {
  let totalRevenue = 0;
  let totalReplenishCost = 0;
  let totalInitialAmount = 0;

  for (const rec of Object.values(state.dailyRecords)) {
    for (const val of Object.values(rec.machineRevenues || {})) {
      totalRevenue += Number(val) || 0;
    }
    for (const log of rec.supplyLogs || []) {
      if (log.type === 'dispense') continue;
      if (log.type === 'initial') {
        totalInitialAmount += Number(log.totalAmount) || 0;
      } else {
        const sign = log.type === 'return' ? -1 : 1;
        totalReplenishCost += sign * (Number(log.totalAmount) || 0);
      }
    }
  }

  let totalPurchase = 0;
  for (const p of state.purchases) {
    totalPurchase += Number(p.totalAmount) || 0;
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

/**
 * Computes per-product inventory across:
 * 1) Total Purchases (사입)
 * 2) Total Supplied to Machines (누적 투입 차감)
 * 3) Warehouse Stock (창고 재고 = 총 사입 - 누적 투입)
 * 4) Machine Stock (현재 기계(1~20)에 들어가 있는 재고)
 * 5) Combined Stock (창고 + 기계 합계)
 */
export function computeInventorySummaries(state: AppState): {
  products: ProductInventorySummary[];
  totals: {
    totalPurchasedQty: number;
    totalPurchasedAmount: number;
    warehouseQty: number;
    warehouseAmount: number;
    machineQty: number;
    machineAmount: number;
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
    machineQty: number;
    machineAmount: number;
  }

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
        machineQty: 0,
        machineAmount: 0,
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
  }

  // 2. Daily supply/return logs across ALL stores (shared warehouse stock deductions)
  const allStores = getAllStores(state);
  for (const branch of allStores) {
    for (const rec of Object.values(branch.dailyRecords || {})) {
      for (const log of rec.supplyLogs || []) {
        if (!log.productName.trim() || log.type === 'dispense') continue;
        const acc = ensure(log.productName);
        const sign = log.type === 'return' ? -1 : 1;
        acc.totalSuppliedQty += sign * (Number(log.quantity) || 0);
        if (acc.latestUnitPrice === 0 && log.unitPrice > 0) {
          acc.latestUnitPrice = log.unitPrice;
        }
      }
    }
  }

  // 3. Current stock inside machines for the ACTIVE store only
  for (const m of state.machines) {
    for (const slot of m.slots) {
      if (!slot.productName.trim()) continue;
      const qty = Math.max(0, Number(slot.quantity) || 0);
      const acc = ensure(slot.productName);
      const effectivePrice = slot.unitPrice > 0 ? slot.unitPrice : acc.latestUnitPrice;
      acc.machineQty += qty;
      acc.machineAmount += qty * effectivePrice;
      if (acc.latestUnitPrice === 0 && slot.unitPrice > 0) {
        acc.latestUnitPrice = slot.unitPrice;
      }
    }
  }

  const products: ProductInventorySummary[] = [];
  let totalPurchasedQty = 0;
  let totalPurchasedAmount = 0;
  let warehouseQtyTotal = 0;
  let warehouseAmountTotal = 0;
  let machineQtyTotal = 0;
  let machineAmountTotal = 0;

  for (const acc of map.values()) {
    const avgUnitPrice =
      acc.totalPurchasedQty > 0
        ? Math.round(acc.totalPurchasedAmount / acc.totalPurchasedQty)
        : acc.latestUnitPrice;
    const valuationPrice = acc.latestUnitPrice > 0 ? acc.latestUnitPrice : avgUnitPrice;

    const warehouseQty = acc.totalPurchasedQty - acc.totalSuppliedQty;
    const warehouseAmount = warehouseQty * valuationPrice;
    const machineQty = acc.machineQty;
    const machineAmount = acc.machineAmount;
    const combinedQty = warehouseQty + machineQty;
    const combinedAmount = warehouseAmount + machineAmount;

    totalPurchasedQty += acc.totalPurchasedQty;
    totalPurchasedAmount += acc.totalPurchasedAmount;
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
      warehouseQty,
      warehouseAmount,
      machineQty,
      machineAmount,
      combinedQty,
      combinedAmount,
      lastPurchaseDate: acc.latestDate,
    });
  }

  products.sort((a, b) => b.combinedAmount - a.combinedAmount || a.productName.localeCompare(b.productName, 'ko'));

  return {
    products,
    totals: {
      totalPurchasedQty,
      totalPurchasedAmount,
      warehouseQty: warehouseQtyTotal,
      warehouseAmount: warehouseAmountTotal,
      machineQty: machineQtyTotal,
      machineAmount: machineAmountTotal,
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
        if (log.machineId === machine.id && log.type !== 'initial' && log.type !== 'dispense') {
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
        if (log.machineId === machine.id && log.type !== 'initial' && log.type !== 'dispense') {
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
