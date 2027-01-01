export type MachineType = 'single' | 'rotating' | 'quad' | 'locker';

export interface SlotProductHistoryEntry {
  id: string;
  startDate: string; // 적용 시작일 (YYYY-MM-DD)
  endDate?: string; // 교체/종료일 (YYYY-MM-DD, exclusive: 교체 당일부터 비활성)
  productName: string;
  unitPrice: number;
  parLevel?: number;
  slotAlias?: string; // 관물대 칸 표시용 별칭(선택)
}

export interface MachineSlot {
  slotIndex: number; // 1-based index: 1 for single/rotating, 1..4 for quad, 1..40 for locker
  productName: string;
  quantity: number; // machineStock (현재 기계 내 잔여 수량)
  unitPrice: number; // 사입 단가 (auto-fetched from purchase inventory)
  parLevel: number; // recommended minimum stock inside slot
  salePrice?: number; // 판매가 (1회 뽑힘 매출 기준 금액)
  totalPicked?: number; // 누적 뽑힌 횟수
  todayPicked?: number; // 금일 뽑힌 횟수
  pickedDate?: string; // todayPicked 기준 날짜 (YYYY-MM-DD)
  pickedHistory?: Record<string, number>; // 날짜별(YYYY-MM-DD) 뽑힌 횟수 분리 저장
  productHistory?: SlotProductHistoryEntry[]; // 날짜별 제품명·세팅 이력
  slotAlias?: string; // 관물대 칸 표시용 별칭(선택, 미입력 시 productName 표시)
}

export interface MachineConfig {
  id: number; // 1 to 20
  name: string;
  active: boolean; // 사용 (true) / 미사용 (false)
  type: MachineType; // 'single' (1종류형) | 'rotating' (회전형(혼합)) | 'quad' (4종류형) | 'locker' (관물대 40종)
  slots: MachineSlot[];
  memo?: string;
}

export interface PurchaseRecord {
  id: string;
  date: string; // YYYY-MM-DD
  productName: string;
  quantity: number;
  unitPrice: number; // VAT 포함 실단가 (원)
  supplyAmount?: number; // 공급가액 (원)
  vatAmount?: number; // 부가세 VAT (원)
  totalAmount: number; // 총 사입액 = 실지출액 (공급가액 + 부가세)
  vatIncluded?: boolean; // 입력 시 부가세 포함 기준 여부
  supplier: string;
  source: 'manual' | 'invoice-scan';
  memo?: string;
  isLockerPool?: boolean; // 관물대 공용 풀 품목 여부 (가중평균 실단가 적용)
  isOpeningStock?: boolean; // 기초 재고 (앱 도입 전 이월 / 단순 재고 보정 — 사입 지출액 통계 제외)
  createdAt: string;
}

export interface SupplyLogItem {
  id: string;
  machineId: number; // 1 to 20
  slotIndex: number;
  productName: string;
  quantity: number;
  unitPrice: number;
  totalAmount: number;
  type?: 'initial' | 'supply' | 'return' | 'recall' | 'dispense'; // 'initial' (초기 세팅) | 'supply' (추가 보충) | 'return' (반납/회수) | 'recall' (창고 회수 - 원가 무관) | 'dispense' (배출/판매)
  memo?: string;
  createdAt?: number; // Unix ms timestamp for chronological intra-day ordering & reset points
  isMixed?: boolean; // 한 칸 내 혼합 투입(보조 품목) 로그 여부
}

export interface DailyRecord {
  date: string; // YYYY-MM-DD
  machineRevenues: Record<number, number>; // machineId -> daily revenue KRW
  supplyLogs: SupplyLogItem[];
  note?: string;
}

export interface StoreBranch {
  id: string;
  name: string;
  machines: MachineConfig[];
  purchases?: PurchaseRecord[];
  dailyRecords: Record<string, DailyRecord>;
}

export interface AppState {
  storeName: string; // active store display name
  activeStoreId?: string; // active store id (defaults to 'primary')
  stores?: StoreBranch[]; // all registered stores (machines/dailyRecords per store; shared warehouse purchases)
  machines: MachineConfig[]; // active store's machines
  purchases: PurchaseRecord[]; // shared warehouse purchases across all stores
  dailyRecords: Record<string, DailyRecord>; // active store's dailyRecords
}

export interface DaySummary {
  date: string;
  revenue: number; // 매출액 (sum of machine revenues)
  supplyAmount: number; // 당일 원가(추가 보충 - 반납)
  profit: number; // 수익금 (매출액 - 추가 보충 원가)
  purchaseAmount: number; // 사입액 (sum of purchases on this date)
  supplyCount: number; // total qty replenished (추가 보충 - 반납)
  initialAmount: number; // 초기 세팅 금액 (기계 투입 재고 이동, 일 수익금 미차감)
  initialCount: number; // 초기 세팅 수량
  dispenseCount: number; // 당일 배출(판매/뽑힘) 수량
  hasData: boolean;
}

export interface SlotStockLocation {
  machineId: number;
  slotIndex: number;
  qty: number;
  label: string; // e.g., "1-3", "18-13", "12-1"
}

export interface StoreMachineStockSummary {
  storeId: string;
  storeName: string;
  qty: number;
  amount: number;
  locations?: SlotStockLocation[];
}

export interface ProductInventorySummary {
  productName: string;
  latestUnitPrice: number;
  avgUnitPrice: number;
  totalPurchasedQty: number;
  totalPurchasedAmount: number;
  totalSuppliedQty: number;
  totalDispensedQty: number;
  warehouseQty: number; // 총 사입 - 전 매장 순투입 (창고 보관 수량)
  warehouseAmount: number; // 창고 보관 금액
  machineQty: number; // 전 매장 기계내재고 합계 (초기 + 보충 - 배출 - 회수)
  machineAmount: number; // 전 매장 기계내재고 금액 합계
  machineQtyByStore: Record<string, StoreMachineStockSummary>;
  combinedQty: number; // 보관 재고 + 전 매장 기계내재고 합계 (= 누적 사입 - 누적 배출)
  combinedAmount: number; // 창고 + 전 매장 기계 합계 금액
  lastPurchaseDate: string;
  isLockerPool?: boolean; // 관물대 공용 풀 품목 여부
}

export interface MachineAnalytics {
  machineId: number;
  name: string;
  active: boolean;
  type: MachineType;
  monthRevenue: number;
  monthSupplyAmount: number;
  monthSupplyQty: number;
  monthProfit: number;
  profitMarginPct: number;
  currentStockQty: number;
  currentStockAmount: number;
  lowSlotCount: number;
}

export interface MachineProfitabilityItem {
  rank: number;
  machineId: number;
  name: string;
  active: boolean;
  type: MachineType;
  totalRevenue: number;
  totalSupplyCost: number;
  totalSupplyQty: number;
  netProfit: number;
  costRatioPct: number;
  profitMarginPct: number;
  roiPct: number;
  currentStockQty: number;
  currentStockAmount: number;
  activeDaysCount: number;
}

export interface ReplenishmentAlert {
  machineId: number;
  machineName: string;
  machineType: MachineType;
  slotIndex: number;
  productName: string;
  currentQty: number;
  parLevel: number;
  deficit: number;
  warehouseAvailable: number;
  unitPrice: number;
}

export type InvoiceTaxMode = 'vat-excluded' | 'vat-included' | 'unknown';

export interface ScannedInvoiceItem {
  productName: string;
  quantity: number;
  unitPrice: number | null; // VAT 포함 실단가
  totalPrice: number | null; // VAT 포함 실지출액 (supplyAmount + vatAmount)
  supplyAmount?: number | null; // 공급가액
  vatAmount?: number | null; // 부가세(VAT)
  priceIncludesVat?: boolean;
  rawUnitPrice?: number | null; // 명세서 표기 원 단가 (토글 재계산용)
  rawTotalAmount?: number | null; // 명세서 표기 원 합계 (토글 재계산용)
}

export interface ScannedInvoiceResult {
  supplier: string;
  date: string;
  statedTotalAmount?: number | null;
  statedSupplyTotal?: number | null;
  statedVatTotal?: number | null;
  taxMode?: InvoiceTaxMode;
  items: ScannedInvoiceItem[];
}

export interface InventoryProductEdit {
  originalName: string;
  nextName: string;
  unitPrice: number;
  warehouseQty: number;
  isAdjustment?: boolean; // true when triggered from [재고 보정] (marks adjustment purchase as non-cash opening stock)
}

export interface SlotDailyAutoSyncPayload {
  machineId: number;
  slotIndex: number;
  productName: string;
  unitPrice: number;
  currentQty?: number;
  initialQty?: number;
  replenishQty?: number;
  supplyBreakdown?: {
    morning: number;
    afternoon: number;
    extra: number;
  };
  dispenseQty?: number;
  parLevel?: number;
  slotAlias?: string;
  isMixedItem?: boolean; // true when syncing a secondary mixed product inside a 1종/4종 slot
  auditConfirmed?: boolean; // true when user explicitly entered a morning audit count (including equal to 전일 잔여)
  clearEmptyAudit?: boolean; // true when user cleared morning audit input back to blank (removes 0-qty audit marker only)
}

export interface AutoSyncResult {
  ok: boolean;
  error?: string;
}

export type AppTab = 'diary' | 'day-detail' | 'machines' | 'inventory' | 'analytics';
