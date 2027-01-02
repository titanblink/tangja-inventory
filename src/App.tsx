/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import { Cloud, CloudOff, LogOut } from 'lucide-react';
import { TopBar } from './components/TopBar';
import { MonthlyDiaryView } from './components/MonthlyDiaryView';
import { DailyDetailView } from './components/DailyDetailView';
import { MachinesView } from './components/MachinesView';
import { InventoryView } from './components/InventoryView';
import { AnalyticsView } from './components/AnalyticsView';
import { ImeTextInput } from './components/ImeTextInput';
import {
  createDefaultMachines,
  createEmptyState,
  createInitialSeedState,
} from './data/seedData';
import { auth, googleProvider, testFirestoreConnection } from './firebase';
import {
  createStoreBranchInFirestore,
  deleteMachineDoc,
  deletePurchaseDoc,
  deletePurchasesBatch,
  deleteStoreBranchInFirestore,
  ensureStoreInFirestore,
  overwriteStoreInFirestore,
  subscribeStoreFromFirestore,
  syncDailyLedgerDoc,
  syncMachineDoc,
  syncMachineSlotsDoc,
  syncMachinesBatch,
  syncPurchasesBatch,
  syncStoreName,
  updatePurchasesBatch,
} from './services/firestoreSync';
import type {
  AppState,
  AppTab,
  AutoSyncResult,
  DailyRecord,
  InventoryProductEdit,
  MachineConfig,
  MachineType,
  PurchaseRecord,
  SlotDailyAutoSyncPayload,
  SlotProductHistoryEntry,
  StoreBranch,
  SupplyLogItem,
} from './types';
import {
  AUDIT_LOG_MEMO_PREFIX,
  LOCKER_DISPENSE_EMPTY_MEMOS,
  LOCKER_RECALL_MEMOS,
  SUPPLY_SLOT_MEMOS,
  type SupplyTimeSlot,
  computeBranchSlotStockMap,
  computeInventorySummaries,
  getAllStores,
  getLatestOpenHistoryEntry,
  getSlotHistoryEntries,
  getSlotLiveMetrics,
  getSlotStockFromLogs,
  getTodayStr,
  getWarehouseStockAlert,
  isAuditAdjustmentLog,
  isProductLockerPool,
  lookupProductUnitPrice,
  normalizeAppState,
  normalizeProductName,
  parseSupplyTimeSlot,
  resizeMachineSlots,
  resolvePurchaseAmounts,
  resolveSlotHistoryForDate,
  sortSupplyLogsChronologically,
  syncSlotHistoryWithLogs,
} from './utils/calculations';

const LOCAL_STORAGE_KEY = 'cranenote_state_v1';
const LOCAL_ACTIVE_STORE_KEY = 'cranenote_active_store_v1';
const LOCAL_DIRTY_AT_KEY = 'cranenote_dirty_at_v1';

function getSavedActiveStoreId(): string {
  try {
    return localStorage.getItem(LOCAL_ACTIVE_STORE_KEY) || 'primary';
  } catch {
    return 'primary';
  }
}

function mutateActiveBranch(
  prev: AppState,
  updater: (branch: StoreBranch) => StoreBranch
): AppState {
  const allStores = getAllStores(prev);
  const activeId = prev.activeStoreId || allStores[0]?.id || 'primary';
  let nextActive: StoreBranch | null = null;

  const nextStores = allStores.map((b) => {
    if (b.id !== activeId) return b;
    nextActive = updater(b);
    return nextActive;
  });

  const resolved = nextActive ?? nextStores[0];
  return {
    ...prev,
    storeName: resolved.name,
    activeStoreId: resolved.id,
    stores: nextStores,
    machines: resolved.machines,
    purchases: prev.purchases,
    dailyRecords: resolved.dailyRecords,
  };
}

export default function App() {
  const [state, setState] = useState<AppState | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [authReady, setAuthReady] = useState<boolean>(false);
  const [user, setUser] = useState<User | null>(null);
  const [cloudSynced, setCloudSynced] = useState<boolean>(false);
  const [authBusy, setAuthBusy] = useState<boolean>(false);

  const [activeTab, setActiveTab] = useState<AppTab>('diary');
  const [currentYearMonth, setCurrentYearMonth] = useState<string>(() =>
    getTodayStr().slice(0, 7)
  );
  const [selectedDate, setSelectedDate] = useState<string>(getTodayStr());
  const [inventoryFocusedDate, setInventoryFocusedDate] = useState<string>('');
  const [inventoryInputMode, setInventoryInputMode] = useState<'manual' | 'scan'>('manual');
  const [toastMessage, setToastMessage] = useState<string>('');
  const [autoSavedVisible, setAutoSavedVisible] = useState<boolean>(false);
  const [confirmResetMode, setConfirmResetMode] = useState<'none' | 'seed' | 'empty'>('none');

  const saveTimerRef = useRef<number | null>(null);
  const autoSavedTimerRef = useRef<number | null>(null);
  const stateRef = useRef<AppState | null>(null);
  const activeStoreIdRef = useRef<string>(getSavedActiveStoreId());
  stateRef.current = state;
  if (state?.activeStoreId) {
    activeStoreIdRef.current = state.activeStoreId;
  }

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    window.setTimeout(() => {
      setToastMessage((prev) => (prev === msg ? '' : prev));
    }, 3000);
  }, []);

  const showAutoSaved = useCallback(() => {
    setAutoSavedVisible(true);
    if (autoSavedTimerRef.current) {
      window.clearTimeout(autoSavedTimerRef.current);
    }
    autoSavedTimerRef.current = window.setTimeout(() => {
      setAutoSavedVisible(false);
      autoSavedTimerRef.current = null;
    }, 2000);
  }, []);

  // 1. Validate Firestore connectivity on boot & track Firebase Auth state
  useEffect(() => {
    testFirestoreConnection();
    const unsubAuth = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
      setAuthReady(true);
    });
    return () => unsubAuth();
  }, []);

  // 2. Load initial local/Express state while auth resolves
  useEffect(() => {
    let cancelled = false;
    async function load() {
      const preferredId = getSavedActiveStoreId();
      const cached = localStorage.getItem(LOCAL_STORAGE_KEY);
      const dirtyAtRaw = Number(localStorage.getItem(LOCAL_DIRTY_AT_KEY) || '0');
      const hasRecentLocalEdit =
        Boolean(cached) && Number.isFinite(dirtyAtRaw) && Date.now() - dirtyAtRaw < 15000;

      if (hasRecentLocalEdit && cached) {
        try {
          const parsedLocal = normalizeAppState(JSON.parse(cached) as AppState, preferredId);
          if (!cancelled) {
            setState(parsedLocal);
            setIsLoading(false);
          }
          // Flush any un-synced local state to server
          fetch('/api/state', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(parsedLocal),
            keepalive: true,
          })
            .then((res) => {
              if (res.ok) localStorage.removeItem(LOCAL_DIRTY_AT_KEY);
            })
            .catch(() => {});
          return;
        } catch {
          // fallback to server load below
        }
      }

      try {
        const res = await fetch('/api/state');
        if (!res.ok) throw new Error('서버 응답 오류');
        const raw = (await res.json()) as AppState;
        const normalized = normalizeAppState(raw, preferredId);
        if (!cancelled) {
          setState(normalized);
          localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(normalized));
        }
      } catch {
        if (!cancelled) {
          if (cached) {
            try {
              const normalized = normalizeAppState(JSON.parse(cached) as AppState, preferredId);
              setState(normalized);
            } catch {
              setState(normalizeAppState(createEmptyState(), preferredId));
            }
          } else {
            setState(normalizeAppState(createEmptyState(), preferredId));
          }
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, []);

  // 3. Attach Firestore real-time listeners ONLY when authReady and user is authenticated
  useEffect(() => {
    if (!authReady || !user) {
      setCloudSynced(false);
      return;
    }

    let unsubFirestore: (() => void) | null = null;
    let active = true;

    async function connectCloud() {
      const seedFallback = stateRef.current ?? createEmptyState();
      await ensureStoreInFirestore(user!.uid, seedFallback);
      if (!active) return;

      unsubFirestore = subscribeStoreFromFirestore(
        user!.uid,
        () => activeStoreIdRef.current,
        (cloudState) => {
          stateRef.current = cloudState;
          setState(cloudState);
          setCloudSynced(true);
          try {
            localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(cloudState));
            if (cloudState.activeStoreId) {
              localStorage.setItem(LOCAL_ACTIVE_STORE_KEY, cloudState.activeStoreId);
            }
          } catch {
            // ignore
          }
        }
      );
    }

    connectCloud().catch((err) => {
      console.error('Cloud connection error:', err);
      showToast('클라우드 동기화 연결 중 오류가 발생했습니다.');
    });

    return () => {
      active = false;
      if (unsubFirestore) unsubFirestore();
    };
  }, [authReady, user, showToast]);

  // Persist changes to Express/localStorage as well (safe across fast refreshes)
  const persistLocal = useCallback((nextState: AppState) => {
    try {
      localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(nextState));
      localStorage.setItem(LOCAL_DIRTY_AT_KEY, String(Date.now()));
      if (nextState.activeStoreId) {
        localStorage.setItem(LOCAL_ACTIVE_STORE_KEY, nextState.activeStoreId);
      }
    } catch {
      // ignore storage quota errors
    }

    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = window.setTimeout(() => {
      fetch('/api/state', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(nextState),
        keepalive: true,
      })
        .then((res) => {
          if (res.ok) {
            try {
              localStorage.removeItem(LOCAL_DIRTY_AT_KEY);
            } catch {
              // ignore
            }
          }
        })
        .catch(() => {
          // ignore if offline
        });
    }, 180);
  }, []);

  useEffect(() => {
    const flushPendingSave = () => {
      if (saveTimerRef.current && stateRef.current) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
        fetch('/api/state', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(stateRef.current),
          keepalive: true,
        }).catch(() => {});
      }
    };
    window.addEventListener('beforeunload', flushPendingSave);
    return () => window.removeEventListener('beforeunload', flushPendingSave);
  }, []);

  const updateAppState = useCallback(
    (updater: (prev: AppState) => AppState) => {
      const current = stateRef.current;
      if (!current) return;
      const next = updater(current);
      if (next === current) return;
      stateRef.current = next;
      setState(next);
      persistLocal(next);
    },
    [persistLocal]
  );

  // Auth Actions
  const handleGoogleSignIn = async () => {
    setAuthBusy(true);
    try {
      await signInWithPopup(auth, googleProvider);
      showToast('Google 계정에 연결되어 Firestore 클라우드 동기화가 활성화되었습니다.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : '로그인을 완료하지 못했습니다.';
      showToast(`로그인 실패: ${msg}`);
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSignOut = async () => {
    await signOut(auth);
    setCloudSynced(false);
    showToast('로그아웃되었습니다. 로컬 장부 모드로 전환됩니다.');
  };

  // Multi-store Handlers
  const handleSelectStore = (storeId: string) => {
    let targetName = '';
    activeStoreIdRef.current = storeId;
    updateAppState((prev) => {
      const normalized = normalizeAppState(prev, storeId);
      targetName = normalized.storeName;
      return normalized;
    });
    if (targetName) {
      showToast(`"${targetName}" 매장으로 전환했습니다.`);
    }
  };

  const handleAddStore = (rawName: string) => {
    const cleanName = rawName.trim().slice(0, 80);
    if (!cleanName) return;

    const newId = `store_${Date.now().toString(36)}`;
    const newBranch: StoreBranch = {
      id: newId,
      name: cleanName,
      machines: createDefaultMachines(20),
      purchases: [],
      dailyRecords: {},
    };

    activeStoreIdRef.current = newId;
    updateAppState((prev) => {
      const existingStores = getAllStores(prev);
      const nextStores = [
        ...existingStores,
        { ...newBranch, purchases: prev.purchases },
      ];
      return {
        ...prev,
        storeName: newBranch.name,
        activeStoreId: newBranch.id,
        stores: nextStores,
        machines: newBranch.machines,
        purchases: prev.purchases,
        dailyRecords: newBranch.dailyRecords,
      };
    });

    if (user) {
      createStoreBranchInFirestore(user.uid, newBranch);
    }
    showToast(
      `"${cleanName}" 매장을 추가했습니다. 창고 보관 재고는 전 매장이 공유하며, 기계·정산은 매장별로 분리됩니다.`
    );
  };

  const handleRenameStore = (storeId: string, rawName: string) => {
    const cleanName = rawName.trim().slice(0, 80);
    if (!cleanName) return;

    updateAppState((prev) => {
      const allStores = getAllStores(prev);
      const nextStores = allStores.map((b) =>
        b.id === storeId ? { ...b, name: cleanName } : b
      );
      const activeId = prev.activeStoreId || allStores[0]?.id || 'primary';
      return {
        ...prev,
        storeName: activeId === storeId ? cleanName : prev.storeName,
        stores: nextStores,
      };
    });

    if (user) {
      syncStoreName(user.uid, cleanName, storeId);
    }
    showToast(`매장 이름을 "${cleanName}"(으)로 변경했습니다.`);
  };

  const handleDeleteStore = (storeId: string) => {
    if (storeId === 'primary') return;
    let deletedName = '';
    const currentActiveId = state?.activeStoreId || 'primary';
    if (currentActiveId === storeId) {
      activeStoreIdRef.current = 'primary';
    }

    updateAppState((prev) => {
      const allStores = getAllStores(prev);
      if (allStores.length <= 1) return prev;
      const target = allStores.find((b) => b.id === storeId);
      deletedName = target?.name || '';
      const remaining = allStores.filter((b) => b.id !== storeId);
      const nextActiveId =
        (prev.activeStoreId || 'primary') === storeId
          ? remaining[0].id
          : prev.activeStoreId || remaining[0].id;
      return normalizeAppState({ ...prev, stores: remaining }, nextActiveId);
    });

    if (user) {
      deleteStoreBranchInFirestore(user.uid, storeId);
    }
    if (deletedName) {
      showToast(`"${deletedName}" 매장을 삭제했습니다.`);
    }
  };

  // Navigation Handlers
  const handleSelectDate = (dateStr: string) => {
    setSelectedDate(dateStr);
    setCurrentYearMonth(dateStr.slice(0, 7));
    setActiveTab('day-detail');
  };

  const handleOpenInventoryForDate = (dateStr: string) => {
    setInventoryFocusedDate(dateStr);
    setInventoryInputMode('manual');
    setActiveTab('inventory');
  };

  const handleQuickScan = () => {
    setInventoryFocusedDate('');
    setInventoryInputMode('scan');
    setActiveTab('inventory');
  };

  const handleNavigate = (tab: AppTab) => {
    if (tab === 'inventory') {
      setInventoryInputMode('manual');
    }
    setActiveTab(tab);
  };

  // Ledger Mutation Handlers (Scoped to active store + Firestore sync)
  const handleUpdateMachineRevenue = (
    dateStr: string,
    machineId: number,
    amount: number
  ) => {
    const storeId = activeStoreIdRef.current;
    let updatedRecord: DailyRecord | null = null;

    updateAppState((prev) =>
      mutateActiveBranch(prev, (branch) => {
        const existing = branch.dailyRecords[dateStr] ?? {
          date: dateStr,
          machineRevenues: {},
          supplyLogs: [],
        };
        updatedRecord = {
          ...existing,
          machineRevenues: {
            ...existing.machineRevenues,
            [machineId]: amount,
          },
        };
        return {
          ...branch,
          dailyRecords: {
            ...branch.dailyRecords,
            [dateStr]: updatedRecord,
          },
        };
      })
    );

    if (user && updatedRecord) {
      syncDailyLedgerDoc(user.uid, updatedRecord, storeId);
    }
  };

  const handleBulkUpdateMachineRevenues = (
    dateStr: string,
    revenuesByMachineId: Record<number, number>
  ) => {
    const storeId = activeStoreIdRef.current;
    let updatedRecord: DailyRecord | null = null;

    updateAppState((prev) =>
      mutateActiveBranch(prev, (branch) => {
        const existing = branch.dailyRecords[dateStr] ?? {
          date: dateStr,
          machineRevenues: {},
          supplyLogs: [],
        };
        updatedRecord = {
          ...existing,
          machineRevenues: {
            ...existing.machineRevenues,
            ...revenuesByMachineId,
          },
        };
        return {
          ...branch,
          dailyRecords: {
            ...branch.dailyRecords,
            [dateStr]: updatedRecord,
          },
        };
      })
    );

    if (user && updatedRecord) {
      syncDailyLedgerDoc(user.uid, updatedRecord, storeId);
    }
  };

  const handleAddSupplyLog = (dateStr: string, item: Omit<SupplyLogItem, 'id'>) => {
    const storeId = activeStoreIdRef.current;
    const isDispense = item.type === 'dispense';
    const newId = `${isDispense ? 'disp' : 'sup'}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const cleanName = normalizeProductName(item.productName);
    let updatedMachine: MachineConfig | null = null;
    let updatedRecord: DailyRecord | null = null;
    let appliedQty = Math.max(0, Math.round(Number(item.quantity) || 0));
    let resolvedName = cleanName;

    updateAppState((prev) =>
      mutateActiveBranch(prev, (branch) => {
        const existingRecord = branch.dailyRecords[dateStr] ?? {
          date: dateStr,
          machineRevenues: {},
          supplyLogs: [],
        };

        if (isDispense) {
          let dispenseApplied = 0;
          const nextMachines = branch.machines.map((m) => {
            if (m.id !== item.machineId) return m;
            let machineChanged = false;
            const nextSlots = m.slots.map((s) => {
              if (s.slotIndex !== item.slotIndex) return s;
              const metrics = getSlotLiveMetrics(s, dateStr);
              const actual = Math.min(appliedQty, metrics.machineStock);
              if (actual <= 0) return s;
              machineChanged = true;
              dispenseApplied = actual;
              resolvedName = cleanName || normalizeProductName(s.productName) || `${item.machineId}번(${item.slotIndex}칸) 제품`;
              const baseHistory =
                s.pickedHistory ??
                (s.pickedDate && s.todayPicked ? { [s.pickedDate]: s.todayPicked } : {});
              const nextTodayPicked = metrics.todayPicked + actual;
              return {
                ...s,
                quantity: Math.max(0, metrics.machineStock - actual),
                salePrice: metrics.salePrice,
                todayPicked: nextTodayPicked,
                totalPicked: metrics.totalPicked + actual,
                pickedDate: dateStr,
                pickedHistory: {
                  ...baseHistory,
                  [dateStr]: nextTodayPicked,
                },
              };
            });
            if (!machineChanged) return m;
            updatedMachine = { ...m, slots: nextSlots };
            return updatedMachine;
          });

          if (dispenseApplied <= 0) {
            appliedQty = 0;
            return branch;
          }
          appliedQty = dispenseApplied;

          updatedRecord = {
            ...existingRecord,
            supplyLogs: [
              ...existingRecord.supplyLogs,
              {
                ...item,
                id: newId,
                productName: resolvedName,
                quantity: appliedQty,
                totalAmount: appliedQty * item.unitPrice,
                type: 'dispense',
                createdAt: Date.now(),
              },
            ],
          };

          return {
            ...branch,
            machines: nextMachines,
            dailyRecords: {
              ...branch.dailyRecords,
              [dateStr]: updatedRecord,
            },
          };
        }

        const nextMachines = branch.machines.map((m) => {
          if (m.id !== item.machineId) return m;
          updatedMachine = {
            ...m,
            slots: m.slots.map((s) => {
              if (s.slotIndex !== item.slotIndex) return s;
              const nextQty =
                item.type === 'initial'
                  ? Math.max(0, item.quantity)
                  : Math.max(0, (s.quantity || 0) + item.quantity);
              return {
                ...s,
                productName: cleanName,
                unitPrice: item.unitPrice > 0 ? item.unitPrice : s.unitPrice,
                quantity: nextQty,
              };
            }),
          };
          return updatedMachine;
        });

        updatedRecord = {
          ...existingRecord,
          supplyLogs: [
            ...existingRecord.supplyLogs,
            {
              ...item,
              id: newId,
              productName: cleanName,
              totalAmount: item.quantity * item.unitPrice,
              createdAt: item.createdAt ?? Date.now(),
            },
          ],
        };

        return {
          ...branch,
          machines: nextMachines,
          dailyRecords: {
            ...branch.dailyRecords,
            [dateStr]: updatedRecord,
          },
        };
      })
    );

    if (isDispense && appliedQty <= 0) {
      showToast('선택한 기계 칸의 잔여 수량이 부족하여 배출을 기록할 수 없습니다.');
      return;
    }

    if (user) {
      if (updatedMachine) syncMachineSlotsDoc(user.uid, updatedMachine, [item.slotIndex], storeId);
      if (updatedRecord) syncDailyLedgerDoc(user.uid, updatedRecord, storeId);
    }

    showToast(
      isDispense
        ? `${item.machineId}번(${item.slotIndex}칸) ${resolvedName} ${appliedQty}개 배출(판매) 기록 완료`
        : item.type === 'initial'
          ? `${item.machineId}번(${item.slotIndex}칸) ${cleanName} ${item.quantity}개 초기 세팅 완료`
          : `${item.machineId}번(${item.slotIndex}칸)에 ${cleanName} ${item.quantity}개 추가 보충 완료`
    );
  };

  const handleDeleteSupplyLog = (dateStr: string, logId: string) => {
    const storeId = activeStoreIdRef.current;
    let updatedMachine: MachineConfig | null = null;
    let updatedRecord: DailyRecord | null = null;
    let deletedType: SupplyLogItem['type'] | undefined;

    updateAppState((prev) =>
      mutateActiveBranch(prev, (branch) => {
        const existingRecord = branch.dailyRecords[dateStr];
        if (!existingRecord) return branch;
        const targetLog = existingRecord.supplyLogs.find((l) => l.id === logId);
        if (!targetLog) return branch;
        deletedType = targetLog.type;

        const isRecallLog = targetLog.type === 'recall';
        const isDispenseLog = targetLog.type === 'dispense';
        const nextSupplyLogs = existingRecord.supplyLogs.filter((l) => l.id !== logId);
        updatedRecord = {
          ...existingRecord,
          supplyLogs: nextSupplyLogs,
        };
        const nextDailyRecords = {
          ...branch.dailyRecords,
          [dateStr]: updatedRecord,
        };
        const nextFullLogMap = computeBranchSlotStockMap({
          ...branch,
          dailyRecords: nextDailyRecords,
        });

        const hasRemainingRecallSameDay =
          isRecallLog &&
          nextSupplyLogs.some(
            (l) =>
              l.machineId === targetLog.machineId &&
              l.slotIndex === targetLog.slotIndex &&
              l.type === 'recall'
          );

        const nextMachines = branch.machines.map((m) => {
          if (m.id !== targetLog.machineId) return m;
          updatedMachine = {
            ...m,
            slots: m.slots.map((s) => {
              if (s.slotIndex !== targetLog.slotIndex) return s;

              let nextHistory = getSlotHistoryEntries(s, m.id, branch.dailyRecords);
              if (isRecallLog && !hasRemainingRecallSameDay) {
                nextHistory = nextHistory.map((h) => {
                  if (h.endDate !== dateStr) return h;
                  const nextLater = nextHistory.find(
                    (other) => other.startDate > h.startDate && other.startDate > dateStr
                  );
                  return {
                    ...h,
                    ...(nextLater ? { endDate: nextLater.startDate } : { endDate: undefined }),
                  };
                });
                const sanitizedHistory = nextHistory.map(({ endDate, ...rest }) =>
                  endDate ? { ...rest, endDate } : rest
                );
                nextHistory = sanitizedHistory;
              }

              const latestOpen = getLatestOpenHistoryEntry(nextHistory);
              const nextProductName = latestOpen ? latestOpen.productName : '';
              const nextUnitPrice = latestOpen ? latestOpen.unitPrice : 0;
              const nextQty = nextProductName
                ? getSlotStockFromLogs(nextFullLogMap, m.id, s.slotIndex, nextProductName)
                : 0;

              if (isDispenseLog) {
                const slotNameKey = normalizeProductName(s.productName).toLowerCase();
                const logNameKey = normalizeProductName(targetLog.productName).toLowerCase();
                const metrics = getSlotLiveMetrics(s, dateStr);
                if (!slotNameKey || slotNameKey === logNameKey) {
                  const nextDatePicked = Math.max(0, metrics.todayPicked - targetLog.quantity);
                  const nextHistoryPicked = {
                    ...(s.pickedHistory ??
                      (s.pickedDate && s.todayPicked ? { [s.pickedDate]: s.todayPicked } : {})),
                  };
                  if (nextDatePicked > 0) {
                    nextHistoryPicked[dateStr] = nextDatePicked;
                  } else {
                    delete nextHistoryPicked[dateStr];
                  }
                  return {
                    ...s,
                    productName: nextProductName,
                    unitPrice: nextUnitPrice,
                    quantity: nextQty,
                    productHistory: nextHistory,
                    todayPicked:
                      s.pickedDate === dateStr || !s.pickedDate ? nextDatePicked : s.todayPicked,
                    totalPicked: Math.max(
                      nextDatePicked,
                      metrics.totalPicked - targetLog.quantity
                    ),
                    pickedHistory: nextHistoryPicked,
                  };
                }
              }

              return {
                ...s,
                productName: nextProductName,
                unitPrice: nextUnitPrice,
                quantity: nextQty,
                productHistory: nextHistory,
              };
            }),
          };
          return updatedMachine;
        });

        return {
          ...branch,
          machines: nextMachines,
          dailyRecords: nextDailyRecords,
        };
      })
    );

    if (user) {
      if (updatedMachine) {
        const deletedSlotIdx = state?.dailyRecords?.[dateStr]?.supplyLogs?.find(
          (l) => l.id === logId
        )?.slotIndex;
        if (deletedSlotIdx !== undefined) {
          syncMachineSlotsDoc(user.uid, updatedMachine, [deletedSlotIdx], storeId);
        } else {
          syncMachineDoc(user.uid, updatedMachine, storeId);
        }
      }
      if (updatedRecord) syncDailyLedgerDoc(user.uid, updatedRecord, storeId);
    }

    showToast(
      deletedType === 'recall'
        ? '회수 내역을 삭제하고 창고·기계 재고를 되돌렸습니다.'
        : deletedType === 'dispense'
          ? '배출 내역을 삭제하고 기계 수량을 복원했습니다.'
          : '내역을 삭제하고 재고를 되돌렸습니다.'
    );
  };

  const handleResetDailyRevenueAndSupply = (dateStr: string) => {
    const storeId = activeStoreIdRef.current;
    const updatedMachinesMap = new Map<number, MachineConfig>();
    let updatedRecord: DailyRecord | null = null;

    updateAppState((prev) =>
      mutateActiveBranch(prev, (branch) => {
        const existingRecord = branch.dailyRecords[dateStr];
        if (!existingRecord) return branch;

        const logs = existingRecord.supplyLogs ?? [];
        const hasRevenues = Object.values(existingRecord.machineRevenues ?? {}).some(
          (v) => (Number(v) || 0) !== 0
        );
        if (logs.length === 0 && !hasRevenues && Object.keys(existingRecord.machineRevenues ?? {}).length === 0) {
          return branch;
        }

        const dispenseRevertMap = new Map<string, number>();
        for (const log of logs) {
          if (log.type === 'dispense') {
            const slotKey = `${log.machineId}::${log.slotIndex}`;
            dispenseRevertMap.set(slotKey, (dispenseRevertMap.get(slotKey) ?? 0) + log.quantity);
          }
        }

        updatedRecord = {
          ...existingRecord,
          machineRevenues: {},
          supplyLogs: [],
        };
        const nextDailyRecords = {
          ...branch.dailyRecords,
          [dateStr]: updatedRecord,
        };
        const nextFullLogMap = computeBranchSlotStockMap({
          ...branch,
          dailyRecords: nextDailyRecords,
        });

        const nextMachines = branch.machines.map((m) => {
          let changed = false;
          const nextSlots = m.slots.map((s) => {
            const baseHistory = getSlotHistoryEntries(s, m.id, branch.dailyRecords);
            const hasHistoryTouch = baseHistory.some(
              (h) => h.startDate === dateStr || h.endDate === dateStr
            );
            const dispenseRevert = dispenseRevertMap.get(`${m.id}::${s.slotIndex}`) ?? 0;

            const nextHistory = baseHistory
              .filter((h) => {
                if (h.startDate !== dateStr) return true;
                // Keep entry only if later dates still have logs for it
                const hasLaterLogs = Object.entries(nextDailyRecords).some(
                  ([d, r]) =>
                    d > dateStr &&
                    (r.supplyLogs || []).some(
                      (l) => l.machineId === m.id && l.slotIndex === s.slotIndex
                    )
                );
                return hasLaterLogs;
              })
              .map((h) => {
                if (h.endDate !== dateStr) return h;
                const { endDate: _removed, ...rest } = h;
                return rest;
              });

            const latestOpen = getLatestOpenHistoryEntry(nextHistory);
            const nextProductName = latestOpen ? latestOpen.productName : '';
            const nextUnitPrice = latestOpen ? latestOpen.unitPrice : 0;
            const nextQty = nextProductName
              ? getSlotStockFromLogs(nextFullLogMap, m.id, s.slotIndex, nextProductName)
              : 0;

            if (
              nextQty === (s.quantity || 0) &&
              nextProductName === s.productName &&
              dispenseRevert === 0 &&
              !hasHistoryTouch
            ) {
              return s;
            }
            changed = true;
            if (dispenseRevert > 0) {
              const metrics = getSlotLiveMetrics(s, dateStr);
              const nextDatePicked = Math.max(0, metrics.todayPicked - dispenseRevert);
              const nextPickedHistory = {
                ...(s.pickedHistory ??
                  (s.pickedDate && s.todayPicked ? { [s.pickedDate]: s.todayPicked } : {})),
              };
              if (nextDatePicked > 0) {
                nextPickedHistory[dateStr] = nextDatePicked;
              } else {
                delete nextPickedHistory[dateStr];
              }
              return {
                ...s,
                productName: nextProductName,
                unitPrice: nextUnitPrice,
                quantity: nextQty,
                productHistory: nextHistory,
                todayPicked:
                  s.pickedDate === dateStr || !s.pickedDate ? nextDatePicked : s.todayPicked,
                totalPicked: Math.max(nextDatePicked, metrics.totalPicked - dispenseRevert),
                pickedHistory: nextPickedHistory,
              };
            }
            return {
              ...s,
              productName: nextProductName,
              unitPrice: nextUnitPrice,
              quantity: nextQty,
              productHistory: nextHistory,
            };
          });
          if (!changed) return m;
          const updatedMachine = { ...m, slots: nextSlots };
          updatedMachinesMap.set(m.id, updatedMachine);
          return updatedMachine;
        });

        return {
          ...branch,
          machines: nextMachines,
          dailyRecords: nextDailyRecords,
        };
      })
    );

    if (user) {
      for (const machine of updatedMachinesMap.values()) {
        syncMachineDoc(user.uid, machine, storeId);
      }
      if (updatedRecord) {
        syncDailyLedgerDoc(user.uid, updatedRecord, storeId);
      }
    }

    showToast(`${dateStr} 당일 매출액 및 투입·배출 내역을 초기화했습니다.`);
  };

  const handleUpdateMachine = (
    machineId: number,
    updater: (m: MachineConfig) => MachineConfig
  ) => {
    const storeId = activeStoreIdRef.current;
    let updatedMachine: MachineConfig | null = null;

    updateAppState((prev) =>
      mutateActiveBranch(prev, (branch) => ({
        ...branch,
        machines: branch.machines.map((m) => {
          if (m.id !== machineId) return m;
          updatedMachine = updater(m);
          return updatedMachine;
        }),
      }))
    );

    if (user && updatedMachine) {
      syncMachineDoc(user.uid, updatedMachine, storeId);
    }
  };

  const handleChangeMachineType = (machineId: number, newType: MachineType) => {
    const storeId = activeStoreIdRef.current;
    let updatedMachine: MachineConfig | null = null;

    updateAppState((prev) =>
      mutateActiveBranch(prev, (branch) => ({
        ...branch,
        machines: branch.machines.map((m) => {
          if (m.id !== machineId || m.type === newType) return m;
          updatedMachine = {
            ...m,
            type: newType,
            slots: resizeMachineSlots(m.slots, newType),
          };
          return updatedMachine;
        }),
      }))
    );

    if (user && updatedMachine) {
      syncMachineDoc(user.uid, updatedMachine, storeId);
    }
  };

  const handleUpdateSlotParLevel = (
    machineId: number,
    slotIndex: number,
    nextParLevel: number,
    dateStr?: string
  ) => {
    const cleanPar = Math.max(0, Math.round(Number(nextParLevel) || 0));
    const storeId = activeStoreIdRef.current;
    let didChange = false;
    let updatedMachine: MachineConfig | null = null;

    updateAppState((prev) =>
      mutateActiveBranch(prev, (branch) => ({
        ...branch,
        machines: branch.machines.map((m) => {
          if (m.id !== machineId) return m;
          const target = m.slots.find((s) => s.slotIndex === slotIndex);
          if (!target) return m;

          const baseHistory = getSlotHistoryEntries(target, machineId, branch.dailyRecords);
          const targetEntry = dateStr
            ? resolveSlotHistoryForDate(target, machineId, branch.dailyRecords, dateStr).entry
            : getLatestOpenHistoryEntry(baseHistory);

          const nextHistory = targetEntry
            ? baseHistory.map((h) => (h.id === targetEntry.id ? { ...h, parLevel: cleanPar } : h))
            : baseHistory;

          const latestOpen = getLatestOpenHistoryEntry(nextHistory);
          const shouldUpdateTopPar =
            !dateStr || !targetEntry || (latestOpen && targetEntry.id === latestOpen.id);
          const nextTopPar = shouldUpdateTopPar ? cleanPar : target.parLevel;

          if (
            nextTopPar === target.parLevel &&
            JSON.stringify(nextHistory) === JSON.stringify(target.productHistory ?? [])
          ) {
            return m;
          }

          didChange = true;
          updatedMachine = {
            ...m,
            slots: m.slots.map((s) =>
              s.slotIndex === slotIndex
                ? { ...s, parLevel: nextTopPar, productHistory: nextHistory }
                : s
            ),
          };
          return updatedMachine;
        }),
      }))
    );

    if (didChange) {
      if (user && updatedMachine) {
        syncMachineSlotsDoc(user.uid, updatedMachine, [slotIndex], storeId);
      }
      showAutoSaved();
    }
  };

  const handleSyncSlotDailyEntry = (
    dateStr: string,
    payload: SlotDailyAutoSyncPayload
  ): AutoSyncResult => {
    const storeId = activeStoreIdRef.current;
    let updatedMachine: MachineConfig | null = null;
    let updatedRecord: DailyRecord | null = null;
    const extraUpdatedLedgers: DailyRecord[] = [];
    let blockedError = '';
    let didMutate = false;

    updateAppState((prev) => {
      const allStores = getAllStores(prev);
      const activeId = prev.activeStoreId || allStores[0]?.id || 'primary';
      const branch = allStores.find((b) => b.id === activeId) ?? allStores[0];
      const machine = branch?.machines.find((m) => m.id === payload.machineId);
      const slot = machine?.slots.find((s) => s.slotIndex === payload.slotIndex);
      if (!branch || !machine || !slot) return prev;

      const rawBaseHistory = getSlotHistoryEntries(slot, payload.machineId, branch.dailyRecords);
      // If stored productHistory was wiped/empty while chronological logs still exist,
      // rebuild from logs so editing one date never loses D-1 carryover entries.
      const baseHistory =
        rawBaseHistory.length > 0
          ? rawBaseHistory
          : syncSlotHistoryWithLogs(slot, payload.machineId, branch.dailyRecords);
      const dateHistory = resolveSlotHistoryForDate(
        slot,
        payload.machineId,
        branch.dailyRecords,
        dateStr
      );

      const existingRecord = branch.dailyRecords[dateStr] ?? {
        date: dateStr,
        machineRevenues: {},
        supplyLogs: [],
      };
      // Always operate on chronologically sorted logs so same-day [회수] → [초기] → [보충]
      // indices and timestamps remain 100% deterministic.
      const logs = sortSupplyLogsChronologically(existingRecord.supplyLogs ?? []);
      const isMatchingSlot = (l: SupplyLogItem) =>
        l.machineId === payload.machineId && l.slotIndex === payload.slotIndex;

      // Dedicated isolated path for secondary mixed products inside 1종/4종 slots
      if (payload.isMixedItem) {
        const cleanMixedName = normalizeProductName(payload.productName);
        if (!cleanMixedName) return prev;
        const mixedKey = cleanMixedName.toLowerCase();
        const isTargetMixedLog = (l: SupplyLogItem) =>
          isMatchingSlot(l) &&
          Boolean(l.isMixed) &&
          l.type !== 'recall' &&
          l.type !== 'return' &&
          normalizeProductName(l.productName).toLowerCase() === mixedKey;

        let prevInitialQty = 0;
        let prevSupplyQty = 0;
        let prevSupplyMorningQty = 0;
        let prevSupplyAfternoonQty = 0;
        let prevSupplyExtraQty = 0;
        let prevSupplyUnlabeledQty = 0;
        let prevDispenseQty = 0;
        let prevAuditInitQty = 0;
        let prevAuditDispenseQty = 0;
        let prevHasZeroAuditMarker = false;
        let prevLogUnitPrice = 0;
        let existingInitialId: string | undefined;
        let existingSupplyId: string | undefined;
        let existingSupplyMorningId: string | undefined;
        let existingSupplyAfternoonId: string | undefined;
        let existingSupplyExtraId: string | undefined;
        let existingDispenseId: string | undefined;
        let existingAuditInitId: string | undefined;
        let existingAuditDispenseId: string | undefined;
        let existingInitialTs: number | undefined;
        let existingSupplyTs: number | undefined;
        let existingSupplyMorningTs: number | undefined;
        let existingSupplyAfternoonTs: number | undefined;
        let existingSupplyExtraTs: number | undefined;
        let existingDispenseTs: number | undefined;
        let existingAuditInitTs: number | undefined;
        let existingAuditDispenseTs: number | undefined;

        for (const l of logs) {
          if (!isTargetMixedLog(l)) continue;
          const q = Math.max(0, Math.round(Number(l.quantity) || 0));
          const logTs =
            typeof l.createdAt === 'number' && Number.isFinite(l.createdAt) && l.createdAt > 0
              ? l.createdAt
              : undefined;
          if ((Number(l.unitPrice) || 0) > 0) prevLogUnitPrice = Math.round(Number(l.unitPrice));
          if (isAuditAdjustmentLog(l)) {
            if (l.type === 'dispense') {
              prevAuditDispenseQty += q;
              if (q === 0) prevHasZeroAuditMarker = true;
              if (!existingAuditDispenseId) {
                existingAuditDispenseId = l.id;
                existingAuditDispenseTs = logTs;
              }
            } else {
              prevAuditInitQty += q;
              if (!existingAuditInitId) {
                existingAuditInitId = l.id;
                existingAuditInitTs = logTs;
              }
            }
          } else if (l.type === 'initial') {
            prevInitialQty += q;
            if (!existingInitialId) {
              existingInitialId = l.id;
              existingInitialTs = logTs;
            }
          } else if (l.type === 'dispense') {
            prevDispenseQty += q;
            if (!existingDispenseId) {
              existingDispenseId = l.id;
              existingDispenseTs = logTs;
            }
          } else if (!l.type || l.type === 'supply') {
            prevSupplyQty += q;
            const timeSlot = parseSupplyTimeSlot(l);
            if (timeSlot === 'morning') {
              prevSupplyMorningQty += q;
              if (!existingSupplyMorningId) {
                existingSupplyMorningId = l.id;
                existingSupplyMorningTs = logTs;
              }
            } else if (timeSlot === 'afternoon') {
              prevSupplyAfternoonQty += q;
              if (!existingSupplyAfternoonId) {
                existingSupplyAfternoonId = l.id;
                existingSupplyAfternoonTs = logTs;
              }
            } else if (timeSlot === 'extra') {
              prevSupplyExtraQty += q;
              if (!existingSupplyExtraId) {
                existingSupplyExtraId = l.id;
                existingSupplyExtraTs = logTs;
              }
            } else {
              prevSupplyUnlabeledQty += q;
              if (!existingSupplyId) {
                existingSupplyId = l.id;
                existingSupplyTs = logTs;
              }
            }
          }
        }

        const hasSupplyBreakdown = payload.supplyBreakdown !== undefined;
        const targetSupplyMorning = hasSupplyBreakdown
          ? Math.max(0, Math.round(Number(payload.supplyBreakdown!.morning) || 0))
          : prevSupplyMorningQty;
        const targetSupplyAfternoon = hasSupplyBreakdown
          ? Math.max(0, Math.round(Number(payload.supplyBreakdown!.afternoon) || 0))
          : prevSupplyAfternoonQty;
        const targetSupplyExtra = hasSupplyBreakdown
          ? Math.max(0, Math.round(Number(payload.supplyBreakdown!.extra) || 0))
          : prevSupplyExtraQty;

        const targetInitial =
          payload.initialQty !== undefined
            ? Math.max(0, Math.round(Number(payload.initialQty) || 0))
            : prevInitialQty;
        const targetSupply = hasSupplyBreakdown
          ? targetSupplyMorning + targetSupplyAfternoon + targetSupplyExtra
          : payload.replenishQty !== undefined
            ? Math.max(0, Math.round(Number(payload.replenishQty) || 0))
            : prevSupplyQty;
        const targetDispense =
          payload.dispenseQty !== undefined
            ? Math.max(0, Math.round(Number(payload.dispenseQty) || 0))
            : prevDispenseQty;

        const prevLogMap = computeBranchSlotStockMap(branch, dateStr);
        const prevProductBalance = getSlotStockFromLogs(
          prevLogMap,
          payload.machineId,
          payload.slotIndex,
          cleanMixedName
        );
        const prevAuditNet = prevAuditInitQty - prevAuditDispenseQty;
        const deltaInitial = targetInitial - prevInitialQty;
        const currentStartingWithAudit = Math.max(
          0,
          prevProductBalance - prevSupplyQty + prevDispenseQty
        );
        const preAuditStartingStock = Math.max(
          0,
          currentStartingWithAudit - prevAuditNet + deltaInitial
        );
        const rawCurrentQty =
          payload.currentQty !== undefined
            ? Math.max(0, Math.round(Number(payload.currentQty) || 0))
            : undefined;
        const clampedCurrentQty =
          rawCurrentQty !== undefined
            ? Math.max(preAuditStartingStock, rawCurrentQty)
            : undefined;
        const targetAuditNet =
          clampedCurrentQty !== undefined
            ? clampedCurrentQty - preAuditStartingStock
            : prevAuditNet;
        const targetAuditInit = targetAuditNet > 0 ? targetAuditNet : 0;
        const targetAuditDispense = targetAuditNet < 0 ? -targetAuditNet : 0;

        const effectiveStarting =
          clampedCurrentQty !== undefined
            ? clampedCurrentQty
            : Math.max(0, currentStartingWithAudit + deltaInitial);
        const stockAfterSupply = effectiveStarting + targetSupply;
        if (targetDispense > stockAfterSupply) {
          blockedError = `배출수량이 현재 수량과 보충수량 합계(${stockAfterSupply.toLocaleString('ko-KR')}개)보다 많아 반영할 수 없습니다.`;
          return prev;
        }

        const autoPrice = lookupProductUnitPrice(cleanMixedName, prev);
        const resolvedUnitPrice =
          payload.unitPrice > 0
            ? Math.max(0, Math.round(Number(payload.unitPrice) || 0))
            : autoPrice !== null
              ? autoPrice
              : prevLogUnitPrice;

        const ts = Date.now();
        const uidSuffix = `${payload.slotIndex}-${Math.random().toString(36).slice(2, 6)}`;
        const shouldKeepZeroAuditMarker =
          !payload.clearEmptyAudit &&
          targetAuditInit === 0 &&
          targetAuditDispense === 0 &&
          targetDispense === 0 &&
          (Boolean(payload.auditConfirmed) ||
            (prevHasZeroAuditMarker && payload.currentQty === undefined));
        const keptLogs = logs.filter((l) => !isTargetMixedLog(l));
        const rebuilt: SupplyLogItem[] = [];
        if (targetInitial > 0) {
          rebuilt.push({
            id: existingInitialId || `minit-${ts}-${uidSuffix}`,
            machineId: payload.machineId,
            slotIndex: payload.slotIndex,
            productName: cleanMixedName,
            quantity: targetInitial,
            unitPrice: resolvedUnitPrice,
            totalAmount: targetInitial * resolvedUnitPrice,
            type: 'initial',
            isMixed: true,
            createdAt: existingInitialTs ?? ts,
          });
        }
        if (targetAuditInit > 0) {
          rebuilt.push({
            id: existingAuditInitId || `madj-init-${ts}-${uidSuffix}`,
            machineId: payload.machineId,
            slotIndex: payload.slotIndex,
            productName: cleanMixedName,
            quantity: targetAuditInit,
            unitPrice: resolvedUnitPrice,
            totalAmount: targetAuditInit * resolvedUnitPrice,
            type: 'initial',
            memo: AUDIT_LOG_MEMO_PREFIX,
            isMixed: true,
            createdAt: existingAuditInitTs ?? ts + 1,
          });
        }
        if (hasSupplyBreakdown) {
          if (targetSupplyMorning > 0) {
            rebuilt.push({
              id: existingSupplyMorningId || existingSupplyId || `msup-am-${ts}-${uidSuffix}`,
              machineId: payload.machineId,
              slotIndex: payload.slotIndex,
              productName: cleanMixedName,
              quantity: targetSupplyMorning,
              unitPrice: resolvedUnitPrice,
              totalAmount: targetSupplyMorning * resolvedUnitPrice,
              type: 'supply',
              memo: SUPPLY_SLOT_MEMOS.morning,
              isMixed: true,
              createdAt: existingSupplyMorningTs ?? existingSupplyTs ?? ts + 2,
            });
          }
          if (targetSupplyAfternoon > 0) {
            rebuilt.push({
              id: existingSupplyAfternoonId || `msup-pm-${ts}-${uidSuffix}`,
              machineId: payload.machineId,
              slotIndex: payload.slotIndex,
              productName: cleanMixedName,
              quantity: targetSupplyAfternoon,
              unitPrice: resolvedUnitPrice,
              totalAmount: targetSupplyAfternoon * resolvedUnitPrice,
              type: 'supply',
              memo: SUPPLY_SLOT_MEMOS.afternoon,
              isMixed: true,
              createdAt: existingSupplyAfternoonTs ?? ts + 3,
            });
          }
          if (targetSupplyExtra > 0) {
            rebuilt.push({
              id: existingSupplyExtraId || `msup-ex-${ts}-${uidSuffix}`,
              machineId: payload.machineId,
              slotIndex: payload.slotIndex,
              productName: cleanMixedName,
              quantity: targetSupplyExtra,
              unitPrice: resolvedUnitPrice,
              totalAmount: targetSupplyExtra * resolvedUnitPrice,
              type: 'supply',
              memo: SUPPLY_SLOT_MEMOS.extra,
              isMixed: true,
              createdAt: existingSupplyExtraTs ?? ts + 4,
            });
          }
        } else if (targetSupply > 0) {
          rebuilt.push({
            id: existingSupplyId || `msup-${ts}-${uidSuffix}`,
            machineId: payload.machineId,
            slotIndex: payload.slotIndex,
            productName: cleanMixedName,
            quantity: targetSupply,
            unitPrice: resolvedUnitPrice,
            totalAmount: targetSupply * resolvedUnitPrice,
            type: 'supply',
            isMixed: true,
            createdAt: existingSupplyTs ?? ts + 2,
          });
        }
        if (targetDispense > 0) {
          rebuilt.push({
            id: existingDispenseId || `mdisp-${ts}-${uidSuffix}`,
            machineId: payload.machineId,
            slotIndex: payload.slotIndex,
            productName: cleanMixedName,
            quantity: targetDispense,
            unitPrice: resolvedUnitPrice,
            totalAmount: targetDispense * resolvedUnitPrice,
            type: 'dispense',
            isMixed: true,
            createdAt: existingDispenseTs ?? ts + 5,
          });
        }
        if (targetAuditDispense > 0) {
          rebuilt.push({
            id: existingAuditDispenseId || `madj-disp-${ts}-${uidSuffix}`,
            machineId: payload.machineId,
            slotIndex: payload.slotIndex,
            productName: cleanMixedName,
            quantity: targetAuditDispense,
            unitPrice: resolvedUnitPrice,
            totalAmount: targetAuditDispense * resolvedUnitPrice,
            type: 'dispense',
            memo: AUDIT_LOG_MEMO_PREFIX,
            isMixed: true,
            createdAt: existingAuditDispenseTs ?? ts + 6,
          });
        } else if (shouldKeepZeroAuditMarker) {
          rebuilt.push({
            id: existingAuditDispenseId || `madj-disp-${ts}-${uidSuffix}`,
            machineId: payload.machineId,
            slotIndex: payload.slotIndex,
            productName: cleanMixedName,
            quantity: 0,
            unitPrice: resolvedUnitPrice,
            totalAmount: 0,
            type: 'dispense',
            memo: AUDIT_LOG_MEMO_PREFIX,
            isMixed: true,
            createdAt: existingAuditDispenseTs ?? ts + 6,
          });
        }

        const supplyBreakdownChanged =
          hasSupplyBreakdown &&
          (targetSupplyMorning !== prevSupplyMorningQty + prevSupplyUnlabeledQty ||
            targetSupplyAfternoon !== prevSupplyAfternoonQty ||
            targetSupplyExtra !== prevSupplyExtraQty);
        const mixedDeltaDispense =
          targetDispense - prevDispenseQty + (targetAuditDispense - prevAuditDispenseQty);
        const changed =
          deltaInitial !== 0 ||
          targetSupply !== prevSupplyQty ||
          targetDispense !== prevDispenseQty ||
          targetAuditInit !== prevAuditInitQty ||
          targetAuditDispense !== prevAuditDispenseQty ||
          shouldKeepZeroAuditMarker !== prevHasZeroAuditMarker ||
          supplyBreakdownChanged ||
          (rebuilt.length > 0 && resolvedUnitPrice !== prevLogUnitPrice);

        if (!changed) return prev;

        updatedRecord = {
          ...existingRecord,
          supplyLogs: [...keptLogs, ...rebuilt],
        };
        didMutate = true;

        return mutateActiveBranch(prev, (b) => {
          const nextMachines =
            mixedDeltaDispense === 0
              ? b.machines
              : b.machines.map((m) => {
                  if (m.id !== payload.machineId) return m;
                  const nextSlots = m.slots.map((s) => {
                    if (s.slotIndex !== payload.slotIndex) return s;
                    const metrics = getSlotLiveMetrics(s, dateStr);
                    const nextDatePicked = Math.max(0, metrics.todayPicked + mixedDeltaDispense);
                    const basePickedHistory = {
                      ...(s.pickedHistory ??
                        (s.pickedDate && s.todayPicked ? { [s.pickedDate]: s.todayPicked } : {})),
                    };
                    if (nextDatePicked > 0) basePickedHistory[dateStr] = nextDatePicked;
                    else delete basePickedHistory[dateStr];
                    return {
                      ...s,
                      todayPicked: nextDatePicked,
                      totalPicked: Math.max(nextDatePicked, metrics.totalPicked + mixedDeltaDispense),
                      pickedDate: nextDatePicked > 0 ? dateStr : s.pickedDate || '',
                      pickedHistory: basePickedHistory,
                    };
                  });
                  updatedMachine = { ...m, slots: nextSlots };
                  return updatedMachine;
                });

          return {
            ...b,
            machines: nextMachines,
            dailyRecords: {
              ...b.dailyRecords,
              [dateStr]: updatedRecord!,
            },
          };
        });
      }

      let lastCycleResetIdx = -1;
      let lastCycleResetTs = 0;
      for (let i = logs.length - 1; i >= 0; i--) {
        if (
          isMatchingSlot(logs[i]) &&
          !logs[i].isMixed &&
          (logs[i].type === 'recall' || logs[i].type === 'return')
        ) {
          lastCycleResetIdx = i;
          const rTs = Number(logs[i].createdAt);
          if (Number.isFinite(rTs) && rTs > 0) {
            lastCycleResetTs = Math.round(rTs);
          }
          break;
        }
      }

      const oldSlotName = normalizeProductName(dateHistory.productName);
      const nextCleanName = normalizeProductName(payload.productName);
      const resolvedName = nextCleanName || oldSlotName;
      const resolvedNameKey = resolvedName.toLowerCase();
      const placeholderKey = `${payload.machineId}번(${payload.slotIndex}칸) 제품`.toLowerCase();
      const isProductSwitchOnDay = Boolean(
        oldSlotName &&
          nextCleanName &&
          oldSlotName.toLowerCase() !== nextCleanName.toLowerCase()
      );
      const isNewInitialProductSwitch = Boolean(
        isProductSwitchOnDay &&
          payload.initialQty !== undefined &&
          dateHistory.startDate < dateStr
      );

      const isActiveCycleLog = (l: SupplyLogItem, idx: number) => {
        if (!isMatchingSlot(l) || idx <= lastCycleResetIdx) return false;
        if (l.isMixed) return false;
        if (l.type === 'recall' || l.type === 'return') return false;
        const lk = normalizeProductName(l.productName).toLowerCase();
        if (isNewInitialProductSwitch || !oldSlotName) {
          return Boolean(resolvedNameKey) && (lk === resolvedNameKey || lk === placeholderKey);
        }
        if (isProductSwitchOnDay) {
          return (
            lk === oldSlotName.toLowerCase() ||
            lk === resolvedNameKey ||
            lk === placeholderKey
          );
        }
        return !resolvedNameKey || lk === resolvedNameKey || lk === placeholderKey;
      };

      let prevInitialQty = 0;
      let prevSupplyQty = 0;
      let prevSupplyMorningQty = 0;
      let prevSupplyAfternoonQty = 0;
      let prevSupplyExtraQty = 0;
      let prevSupplyUnlabeledQty = 0;
      let prevDispenseQty = 0;
      let prevAuditInitQty = 0;
      let prevAuditDispenseQty = 0;
      let existingInitialId: string | undefined;
      let existingSupplyId: string | undefined;
      let existingSupplyMorningId: string | undefined;
      let existingSupplyAfternoonId: string | undefined;
      let existingSupplyExtraId: string | undefined;
      let existingDispenseId: string | undefined;
      let existingAuditInitId: string | undefined;
      let existingAuditDispenseId: string | undefined;
      let existingInitialTs: number | undefined;
      let existingSupplyTs: number | undefined;
      let existingSupplyMorningTs: number | undefined;
      let existingSupplyAfternoonTs: number | undefined;
      let existingSupplyExtraTs: number | undefined;
      let existingDispenseTs: number | undefined;
      let existingAuditInitTs: number | undefined;
      let existingAuditDispenseTs: number | undefined;

      logs.forEach((l, idx) => {
        if (!isActiveCycleLog(l, idx)) return;
        const qty = Math.max(0, Math.round(Number(l.quantity) || 0));
        const logTs =
          typeof l.createdAt === 'number' && Number.isFinite(l.createdAt) && l.createdAt > 0
            ? l.createdAt
            : undefined;
        if (isAuditAdjustmentLog(l)) {
          if (l.type === 'dispense') {
            prevAuditDispenseQty += qty;
            if (!existingAuditDispenseId) {
              existingAuditDispenseId = l.id;
              existingAuditDispenseTs = logTs;
            }
          } else {
            prevAuditInitQty += qty;
            if (!existingAuditInitId) {
              existingAuditInitId = l.id;
              existingAuditInitTs = logTs;
            }
          }
          return;
        }
        if (l.type === 'initial') {
          prevInitialQty += qty;
          if (!existingInitialId) {
            existingInitialId = l.id;
            existingInitialTs = logTs;
          }
        } else if (l.type === 'dispense') {
          prevDispenseQty += qty;
          if (!existingDispenseId) {
            existingDispenseId = l.id;
            existingDispenseTs = logTs;
          }
        } else if (!l.type || l.type === 'supply') {
          prevSupplyQty += qty;
          const timeSlot = parseSupplyTimeSlot(l);
          if (timeSlot === 'morning') {
            prevSupplyMorningQty += qty;
            if (!existingSupplyMorningId) {
              existingSupplyMorningId = l.id;
              existingSupplyMorningTs = logTs;
            }
          } else if (timeSlot === 'afternoon') {
            prevSupplyAfternoonQty += qty;
            if (!existingSupplyAfternoonId) {
              existingSupplyAfternoonId = l.id;
              existingSupplyAfternoonTs = logTs;
            }
          } else if (timeSlot === 'extra') {
            prevSupplyExtraQty += qty;
            if (!existingSupplyExtraId) {
              existingSupplyExtraId = l.id;
              existingSupplyExtraTs = logTs;
            }
          } else {
            prevSupplyUnlabeledQty += qty;
            if (!existingSupplyId) {
              existingSupplyId = l.id;
              existingSupplyTs = logTs;
            }
          }
        }
      });

      const hasSupplyBreakdown = payload.supplyBreakdown !== undefined;
      const targetSupplyMorning = hasSupplyBreakdown
        ? Math.max(0, Math.round(Number(payload.supplyBreakdown!.morning) || 0))
        : prevSupplyMorningQty;
      const targetSupplyAfternoon = hasSupplyBreakdown
        ? Math.max(0, Math.round(Number(payload.supplyBreakdown!.afternoon) || 0))
        : prevSupplyAfternoonQty;
      const targetSupplyExtra = hasSupplyBreakdown
        ? Math.max(0, Math.round(Number(payload.supplyBreakdown!.extra) || 0))
        : prevSupplyExtraQty;

      const targetInitial =
        payload.initialQty !== undefined
          ? Math.max(0, Math.round(Number(payload.initialQty) || 0))
          : prevInitialQty;
      const targetSupply = hasSupplyBreakdown
        ? targetSupplyMorning + targetSupplyAfternoon + targetSupplyExtra
        : payload.replenishQty !== undefined
          ? Math.max(0, Math.round(Number(payload.replenishQty) || 0))
          : prevSupplyQty;
      const targetDispense =
        payload.dispenseQty !== undefined
          ? Math.max(0, Math.round(Number(payload.dispenseQty) || 0))
          : prevDispenseQty;

      const supplyBreakdownChanged =
        hasSupplyBreakdown &&
        (targetSupplyMorning !== prevSupplyMorningQty + prevSupplyUnlabeledQty ||
          targetSupplyAfternoon !== prevSupplyAfternoonQty ||
          targetSupplyExtra !== prevSupplyExtraQty);

      const deltaInitial = targetInitial - prevInitialQty;
      const deltaSupply = targetSupply - prevSupplyQty;
      const deltaDispense = targetDispense - prevDispenseQty;

      // Compute stock balance strictly up to `dateStr` (for accurate carryover & same-day editing)
      const prevLogMap = computeBranchSlotStockMap(branch, dateStr);
      const balanceLookupName = isNewInitialProductSwitch
        ? nextCleanName
        : isProductSwitchOnDay
          ? getSlotStockFromLogs(prevLogMap, payload.machineId, payload.slotIndex, nextCleanName) >
            0
            ? nextCleanName
            : oldSlotName
          : resolvedName;
      const prevProductBalance = balanceLookupName
        ? getSlotStockFromLogs(prevLogMap, payload.machineId, payload.slotIndex, balanceLookupName)
        : 0;

      const prevAuditNet = prevAuditInitQty - prevAuditDispenseQty;
      const currentStartingWithAudit = Math.max(
        0,
        prevProductBalance - prevSupplyQty + prevDispenseQty
      );
      const preAuditStartingStock = Math.max(
        0,
        currentStartingWithAudit - prevAuditNet + deltaInitial
      );

      const targetAuditNet =
        payload.currentQty !== undefined
          ? Math.max(0, Math.round(Number(payload.currentQty) || 0)) - preAuditStartingStock
          : prevAuditNet;
      const targetAuditInit = targetAuditNet > 0 ? targetAuditNet : 0;
      const targetAuditDispense = targetAuditNet < 0 ? -targetAuditNet : 0;
      const deltaAuditInit = targetAuditInit - prevAuditInitQty;
      const deltaAuditDispense = targetAuditDispense - prevAuditDispenseQty;

      const autoPrice = resolvedName ? lookupProductUnitPrice(resolvedName, prev) : null;
      const resolvedUnitPrice =
        payload.unitPrice > 0
          ? Math.max(0, Math.round(Number(payload.unitPrice) || 0))
          : autoPrice !== null
            ? autoPrice
            : dateHistory.unitPrice || slot.unitPrice || 0;
      const nextParLevel =
        payload.parLevel !== undefined
          ? Math.max(0, Math.round(Number(payload.parLevel) || 0))
          : dateHistory.hasHistoryEntry
            ? dateHistory.parLevel
            : slot.parLevel;
      const oldSlotAlias = (dateHistory.slotAlias || '').trim();
      const hasExplicitAlias = payload.slotAlias !== undefined;
      const nextSlotAlias = hasExplicitAlias
        ? payload.slotAlias!.trim().slice(0, 60)
        : isNewInitialProductSwitch
          ? ''
          : oldSlotAlias;

      const withSlotAlias = (
        entry: SlotProductHistoryEntry,
        aliasVal: string
      ): SlotProductHistoryEntry => {
        const { slotAlias: _prevAlias, ...rest } = entry;
        return aliasVal ? { ...rest, slotAlias: aliasVal } : rest;
      };

      // Update date-scoped productHistory
      let nextHistory: SlotProductHistoryEntry[] = [...baseHistory];
      if (nextCleanName) {
        if (isNewInitialProductSwitch && dateHistory.entry) {
          nextHistory = nextHistory.map((h) =>
            h.id === dateHistory.entry!.id ? { ...h, endDate: dateStr } : h
          );
          const futureEntry = nextHistory.find((h) => h.startDate > dateStr);
          nextHistory.push({
            id: `hist-${dateStr}-${Date.now()}`,
            startDate: dateStr,
            ...(futureEntry ? { endDate: futureEntry.startDate } : {}),
            productName: nextCleanName,
            unitPrice: resolvedUnitPrice,
            parLevel: nextParLevel,
            ...(nextSlotAlias ? { slotAlias: nextSlotAlias } : {}),
          });
          nextHistory.sort((a, b) => a.startDate.localeCompare(b.startDate));
        } else if (dateHistory.entry) {
          nextHistory = nextHistory.map((h) =>
            h.id === dateHistory.entry!.id
              ? withSlotAlias(
                  {
                    ...h,
                    productName: nextCleanName,
                    unitPrice: resolvedUnitPrice,
                    parLevel: nextParLevel,
                  },
                  nextSlotAlias
                )
              : h
          );
        } else {
          // Close any open stored entry covering dateStr if starting a different product on dateStr
          nextHistory = nextHistory.map((h) =>
            h.startDate < dateStr &&
            (!h.endDate || h.endDate > dateStr) &&
            normalizeProductName(h.productName).toLowerCase() !== nextCleanName.toLowerCase()
              ? { ...h, endDate: dateStr }
              : h
          );
          const sameStartIdx = nextHistory.findIndex((h) => h.startDate === dateStr);
          if (sameStartIdx >= 0) {
            nextHistory[sameStartIdx] = withSlotAlias(
              {
                ...nextHistory[sameStartIdx],
                productName: nextCleanName,
                unitPrice: resolvedUnitPrice,
                parLevel: nextParLevel,
              },
              nextSlotAlias
            );
          } else {
            const futureEntry = nextHistory.find((h) => h.startDate > dateStr);
            nextHistory.push({
              id: `hist-${dateStr}-${Date.now()}`,
              startDate: dateStr,
              ...(futureEntry ? { endDate: futureEntry.startDate } : {}),
              productName: nextCleanName,
              unitPrice: resolvedUnitPrice,
              parLevel: nextParLevel,
              ...(nextSlotAlias ? { slotAlias: nextSlotAlias } : {}),
            });
            nextHistory.sort((a, b) => a.startDate.localeCompare(b.startDate));
          }
        }
      } else if (
        dateHistory.entry &&
        dateHistory.startDate === dateStr &&
        targetInitial === 0 &&
        targetSupply === 0 &&
        targetDispense === 0 &&
        targetAuditInit === 0 &&
        targetAuditDispense === 0
      ) {
        nextHistory = nextHistory.filter((h) => h.id !== dateHistory.entry!.id);
      }

      const latestOpenEntry = getLatestOpenHistoryEntry(nextHistory);
      const latestProductName = latestOpenEntry ? latestOpenEntry.productName : '';
      const latestUnitPrice = latestOpenEntry ? latestOpenEntry.unitPrice : 0;
      const latestParLevel = latestOpenEntry?.parLevel ?? nextParLevel;
      const latestSlotAlias = latestOpenEntry ? (latestOpenEntry.slotAlias || '').trim() : '';

      const fullPrevLogMap = computeBranchSlotStockMap(branch);
      const fullCurrentSlotBalance = latestProductName
        ? getSlotStockFromLogs(fullPrevLogMap, payload.machineId, payload.slotIndex, latestProductName)
        : 0;

      const nameChanged = nextCleanName !== oldSlotName;
      const priceChanged = resolvedUnitPrice !== (dateHistory.entry ? dateHistory.unitPrice : slot.unitPrice);
      const parChanged = nextParLevel !== (dateHistory.entry ? dateHistory.parLevel : slot.parLevel);
      const aliasChanged = hasExplicitAlias && nextSlotAlias !== oldSlotAlias;
      const historyChanged =
        !Array.isArray(slot.productHistory) ||
        JSON.stringify(baseHistory) !== JSON.stringify(nextHistory);
      const slotQtyOutOfSync = fullCurrentSlotBalance !== (slot.quantity || 0);
      const topAliasOutOfSync = latestSlotAlias !== (slot.slotAlias || '').trim();
      const hasQtyChange =
        deltaInitial !== 0 ||
        deltaSupply !== 0 ||
        deltaDispense !== 0 ||
        deltaAuditInit !== 0 ||
        deltaAuditDispense !== 0 ||
        supplyBreakdownChanged;

      if (
        !hasQtyChange &&
        !nameChanged &&
        !priceChanged &&
        !parChanged &&
        !aliasChanged &&
        !historyChanged &&
        !slotQtyOutOfSync &&
        !topAliasOutOfSync
      ) {
        return prev;
      }

      // Allow negative warehouse stock so field replenishment/initial setups save smoothly via 0.5s auto-save;
      // shortages are surfaced as soft amber guidance and resolved in [사입·재고관리].

      const metrics = getSlotLiveMetrics(slot, dateStr);
      const effectiveStarting =
        payload.currentQty !== undefined
          ? Math.max(0, Math.round(Number(payload.currentQty) || 0))
          : Math.max(0, currentStartingWithAudit + deltaInitial);
      const stockAfterSupply = effectiveStarting + targetSupply;
      if (targetDispense > stockAfterSupply) {
        blockedError = `배출수량이 현재 수량과 보충수량 합계(${stockAfterSupply.toLocaleString('ko-KR')}개)보다 많아 반영할 수 없습니다.`;
        return prev;
      }

      const logProductName =
        resolvedName || `${payload.machineId}번(${payload.slotIndex}칸) 제품`;
      const rawTs = Date.now();
      // Guarantee post-recall logs always carry a strictly greater timestamp than the recall
      // so same-day [회수] → [초기] → [보충] can never invert order after sorting.
      const ts = lastCycleResetTs > 0 ? Math.max(rawTs, lastCycleResetTs + 1) : rawTs;
      const safeTs = (existingTs: number | undefined, offset: number): number => {
        if (existingTs !== undefined && (lastCycleResetTs === 0 || existingTs > lastCycleResetTs)) {
          return existingTs;
        }
        return ts + offset;
      };
      const isZeroInitialCleanupTarget = (l: SupplyLogItem, idx: number) =>
        payload.initialQty !== undefined &&
        targetInitial === 0 &&
        !isNewInitialProductSwitch &&
        !isProductSwitchOnDay &&
        isMatchingSlot(l) &&
        idx > lastCycleResetIdx &&
        l.type === 'initial' &&
        !isAuditAdjustmentLog(l) &&
        (prevInitialQty > 0 || (Number(l.quantity) || 0) === 0);
      const removedExtraZeroInitialLogs = logs.some(
        (l, idx) => !isActiveCycleLog(l, idx) && isZeroInitialCleanupTarget(l, idx)
      );
      const keptLogs = logs.filter(
        (l, idx) => !isActiveCycleLog(l, idx) && !isZeroInitialCleanupTarget(l, idx)
      );
      const rebuiltSlotLogs: SupplyLogItem[] = [];

      if (targetInitial > 0) {
        rebuiltSlotLogs.push({
          id: existingInitialId || `init-${ts}-${payload.slotIndex}`,
          machineId: payload.machineId,
          slotIndex: payload.slotIndex,
          productName: logProductName,
          quantity: targetInitial,
          unitPrice: resolvedUnitPrice,
          totalAmount: targetInitial * resolvedUnitPrice,
          type: 'initial',
          createdAt: safeTs(existingInitialTs, 0),
        });
      }
      if (targetAuditInit > 0) {
        rebuiltSlotLogs.push({
          id: existingAuditInitId || `adj-init-${ts}-${payload.slotIndex}`,
          machineId: payload.machineId,
          slotIndex: payload.slotIndex,
          productName: logProductName,
          quantity: targetAuditInit,
          unitPrice: resolvedUnitPrice,
          totalAmount: targetAuditInit * resolvedUnitPrice,
          type: 'initial',
          memo: AUDIT_LOG_MEMO_PREFIX,
          createdAt: safeTs(existingAuditInitTs, 1),
        });
      }
      if (hasSupplyBreakdown) {
        if (targetSupplyMorning > 0) {
          rebuiltSlotLogs.push({
            id: existingSupplyMorningId || existingSupplyId || `sup-am-${ts}-${payload.slotIndex}`,
            machineId: payload.machineId,
            slotIndex: payload.slotIndex,
            productName: logProductName,
            quantity: targetSupplyMorning,
            unitPrice: resolvedUnitPrice,
            totalAmount: targetSupplyMorning * resolvedUnitPrice,
            type: 'supply',
            memo: SUPPLY_SLOT_MEMOS.morning,
            createdAt: safeTs(existingSupplyMorningTs ?? existingSupplyTs, 2),
          });
        }
        if (targetSupplyAfternoon > 0) {
          rebuiltSlotLogs.push({
            id: existingSupplyAfternoonId || `sup-pm-${ts}-${payload.slotIndex}`,
            machineId: payload.machineId,
            slotIndex: payload.slotIndex,
            productName: logProductName,
            quantity: targetSupplyAfternoon,
            unitPrice: resolvedUnitPrice,
            totalAmount: targetSupplyAfternoon * resolvedUnitPrice,
            type: 'supply',
            memo: SUPPLY_SLOT_MEMOS.afternoon,
            createdAt: safeTs(existingSupplyAfternoonTs, 3),
          });
        }
        if (targetSupplyExtra > 0) {
          rebuiltSlotLogs.push({
            id: existingSupplyExtraId || `sup-ex-${ts}-${payload.slotIndex}`,
            machineId: payload.machineId,
            slotIndex: payload.slotIndex,
            productName: logProductName,
            quantity: targetSupplyExtra,
            unitPrice: resolvedUnitPrice,
            totalAmount: targetSupplyExtra * resolvedUnitPrice,
            type: 'supply',
            memo: SUPPLY_SLOT_MEMOS.extra,
            createdAt: safeTs(existingSupplyExtraTs, 4),
          });
        }
      } else if (payload.replenishQty === undefined) {
        // Preserve existing time-slotted & unlabeled supply logs when editing other fields (e.g. initial tab)
        if (prevSupplyMorningQty > 0) {
          rebuiltSlotLogs.push({
            id: existingSupplyMorningId || `sup-am-${ts}-${payload.slotIndex}`,
            machineId: payload.machineId,
            slotIndex: payload.slotIndex,
            productName: logProductName,
            quantity: prevSupplyMorningQty,
            unitPrice: resolvedUnitPrice,
            totalAmount: prevSupplyMorningQty * resolvedUnitPrice,
            type: 'supply',
            memo: SUPPLY_SLOT_MEMOS.morning,
            createdAt: safeTs(existingSupplyMorningTs, 2),
          });
        }
        if (prevSupplyAfternoonQty > 0) {
          rebuiltSlotLogs.push({
            id: existingSupplyAfternoonId || `sup-pm-${ts}-${payload.slotIndex}`,
            machineId: payload.machineId,
            slotIndex: payload.slotIndex,
            productName: logProductName,
            quantity: prevSupplyAfternoonQty,
            unitPrice: resolvedUnitPrice,
            totalAmount: prevSupplyAfternoonQty * resolvedUnitPrice,
            type: 'supply',
            memo: SUPPLY_SLOT_MEMOS.afternoon,
            createdAt: safeTs(existingSupplyAfternoonTs, 3),
          });
        }
        if (prevSupplyExtraQty > 0) {
          rebuiltSlotLogs.push({
            id: existingSupplyExtraId || `sup-ex-${ts}-${payload.slotIndex}`,
            machineId: payload.machineId,
            slotIndex: payload.slotIndex,
            productName: logProductName,
            quantity: prevSupplyExtraQty,
            unitPrice: resolvedUnitPrice,
            totalAmount: prevSupplyExtraQty * resolvedUnitPrice,
            type: 'supply',
            memo: SUPPLY_SLOT_MEMOS.extra,
            createdAt: safeTs(existingSupplyExtraTs, 4),
          });
        }
        if (prevSupplyUnlabeledQty > 0) {
          rebuiltSlotLogs.push({
            id: existingSupplyId || `sup-${ts}-${payload.slotIndex}`,
            machineId: payload.machineId,
            slotIndex: payload.slotIndex,
            productName: logProductName,
            quantity: prevSupplyUnlabeledQty,
            unitPrice: resolvedUnitPrice,
            totalAmount: prevSupplyUnlabeledQty * resolvedUnitPrice,
            type: 'supply',
            createdAt: safeTs(existingSupplyTs, 2),
          });
        }
      } else if (targetSupply > 0) {
        rebuiltSlotLogs.push({
          id: existingSupplyId || `sup-${ts}-${payload.slotIndex}`,
          machineId: payload.machineId,
          slotIndex: payload.slotIndex,
          productName: logProductName,
          quantity: targetSupply,
          unitPrice: resolvedUnitPrice,
          totalAmount: targetSupply * resolvedUnitPrice,
          type: 'supply',
          createdAt: safeTs(existingSupplyTs, 2),
        });
      }
      if (targetDispense > 0) {
        rebuiltSlotLogs.push({
          id: existingDispenseId || `disp-${ts}-${payload.slotIndex}`,
          machineId: payload.machineId,
          slotIndex: payload.slotIndex,
          productName: logProductName,
          quantity: targetDispense,
          unitPrice: resolvedUnitPrice,
          totalAmount: targetDispense * resolvedUnitPrice,
          type: 'dispense',
          createdAt: safeTs(existingDispenseTs, 5),
        });
      }
      if (targetAuditDispense > 0) {
        rebuiltSlotLogs.push({
          id: existingAuditDispenseId || `adj-disp-${ts}-${payload.slotIndex}`,
          machineId: payload.machineId,
          slotIndex: payload.slotIndex,
          productName: logProductName,
          quantity: targetAuditDispense,
          unitPrice: resolvedUnitPrice,
          totalAmount: targetAuditDispense * resolvedUnitPrice,
          type: 'dispense',
          memo: AUDIT_LOG_MEMO_PREFIX,
          createdAt: safeTs(existingAuditDispenseTs, 6),
        });
      }

      const nextRecordCandidate: DailyRecord = {
        ...existingRecord,
        supplyLogs: [...keptLogs, ...rebuiltSlotLogs],
      };

      const logsChanged =
        hasQtyChange ||
        removedExtraZeroInitialLogs ||
        ((targetInitial > 0 ||
          targetSupply > 0 ||
          targetDispense > 0 ||
          targetAuditInit > 0 ||
          targetAuditDispense > 0) &&
          (nameChanged || priceChanged));

      if (logsChanged) {
        updatedRecord = nextRecordCandidate;
      }

      // If renaming an active history entry's productName (e.g. typo fix), keep earlier logs in that cycle aligned
      const patchedRecords: Record<string, DailyRecord> = {
        ...branch.dailyRecords,
        ...(updatedRecord ? { [dateStr]: updatedRecord } : {}),
      };
      if (
        !isNewInitialProductSwitch &&
        dateHistory.entry &&
        oldSlotName &&
        nextCleanName &&
        oldSlotName !== nextCleanName
      ) {
        const cycleStart = dateHistory.entry.startDate;
        const cycleEnd = dateHistory.entry.endDate;
        for (const [dKey, rec] of Object.entries(patchedRecords)) {
          if (dKey === dateStr) continue;
          if (dKey < cycleStart || (cycleEnd && dKey >= cycleEnd)) continue;
          let recChanged = false;
          const renamedLogs = (rec.supplyLogs || []).map((l) => {
            if (
              l.machineId === payload.machineId &&
              l.slotIndex === payload.slotIndex &&
              normalizeProductName(l.productName).toLowerCase() === oldSlotName.toLowerCase()
            ) {
              recChanged = true;
              return { ...l, productName: nextCleanName };
            }
            return l;
          });
          if (recChanged) {
            const updatedOther = { ...rec, supplyLogs: renamedLogs };
            patchedRecords[dKey] = updatedOther;
            extraUpdatedLedgers.push(updatedOther);
          }
        }
      }

      const nextLogMap = computeBranchSlotStockMap({
        ...branch,
        dailyRecords: patchedRecords,
      });
      const nextMachineStock = latestProductName
        ? getSlotStockFromLogs(
            nextLogMap,
            payload.machineId,
            payload.slotIndex,
            latestProductName
          )
        : 0;
      const totalDispenseDelta = deltaDispense + deltaAuditDispense;

      didMutate = true;

      return mutateActiveBranch(prev, (b) => {
        const nextMachines = b.machines.map((m) => {
          if (m.id !== payload.machineId) return m;
          const nextSlots = m.slots.map((s) => {
            if (s.slotIndex !== payload.slotIndex) return s;
            if (totalDispenseDelta !== 0) {
              const nextDatePicked = Math.max(0, metrics.todayPicked + totalDispenseDelta);
              const basePickedHistory = {
                ...(s.pickedHistory ??
                  (s.pickedDate && s.todayPicked ? { [s.pickedDate]: s.todayPicked } : {})),
              };
              if (nextDatePicked > 0) {
                basePickedHistory[dateStr] = nextDatePicked;
              } else {
                delete basePickedHistory[dateStr];
              }
              return {
                ...s,
                productName: latestProductName,
                slotAlias: latestSlotAlias || undefined,
                unitPrice: latestUnitPrice,
                quantity: nextMachineStock,
                parLevel: latestParLevel,
                productHistory: nextHistory,
                salePrice: metrics.salePrice,
                todayPicked: nextDatePicked,
                totalPicked: Math.max(nextDatePicked, metrics.totalPicked + totalDispenseDelta),
                pickedDate: nextDatePicked > 0 ? dateStr : s.pickedDate || '',
                pickedHistory: basePickedHistory,
              };
            }
            return {
              ...s,
              productName: latestProductName,
              slotAlias: latestSlotAlias || undefined,
              unitPrice: latestUnitPrice,
              quantity: nextMachineStock,
              parLevel: latestParLevel,
              productHistory: nextHistory,
            };
          });
          updatedMachine = { ...m, slots: nextSlots };
          return updatedMachine;
        });

        return {
          ...b,
          machines: nextMachines,
          dailyRecords: patchedRecords,
        };
      });
    });

    if (blockedError) {
      return { ok: false, error: blockedError };
    }

    if (didMutate) {
      if (user) {
        if (updatedMachine) {
          syncMachineSlotsDoc(user.uid, updatedMachine, [payload.slotIndex], storeId);
        }
        if (updatedRecord) syncDailyLedgerDoc(user.uid, updatedRecord, storeId);
        for (const extraRec of extraUpdatedLedgers) {
          syncDailyLedgerDoc(user.uid, extraRec, storeId);
        }
      }
      showAutoSaved();
    }

    return { ok: true };
  };

  const handleRecallSlotToWarehouse = (
    dateStr: string,
    machineId: number,
    slotIndex: number,
    recallQty: number,
    memoOverride?: string
  ) => {
    const storeId = activeStoreIdRef.current;
    const cleanRecallQty = Math.max(0, Math.round(Number(recallQty) || 0));
    let updatedMachine: MachineConfig | null = null;
    let updatedRecord: DailyRecord | null = null;
    let toastText = '';

    updateAppState((prev) =>
      mutateActiveBranch(prev, (branch) => {
        const machine = branch.machines.find((m) => m.id === machineId);
        const slot = machine?.slots.find((s) => s.slotIndex === slotIndex);
        if (!machine || !slot) return branch;

        const baseHistory = getSlotHistoryEntries(slot, machineId, branch.dailyRecords);
        const dateHistory = resolveSlotHistoryForDate(
          slot,
          machineId,
          branch.dailyRecords,
          dateStr
        );
        const oldName = normalizeProductName(dateHistory.productName || slot.productName);
        const oldUnitPrice = Math.max(
          0,
          Math.round(
            Number(dateHistory.unitPrice) ||
              Number(slot.unitPrice) ||
              (oldName ? lookupProductUnitPrice(oldName, prev) || 0 : 0)
          )
        );
        const logProductName = oldName || `${machineId}번(${slotIndex}칸) 기존 제품`;

        let nextHistory: SlotProductHistoryEntry[] = baseHistory;
        if (dateHistory.entry) {
          nextHistory = baseHistory.map((h) =>
            h.id === dateHistory.entry!.id ? { ...h, endDate: dateStr } : h
          );
        } else if (oldName) {
          nextHistory = [
            ...baseHistory,
            {
              id: `hist-${dateStr}-${Date.now()}`,
              startDate: dateStr,
              endDate: dateStr,
              productName: oldName,
              unitPrice: oldUnitPrice,
              parLevel: slot.parLevel,
            },
          ].sort((a, b) => a.startDate.localeCompare(b.startDate));
        }

        let nextDailyRecords = branch.dailyRecords;
        if (cleanRecallQty > 0) {
          const existingRecord = branch.dailyRecords[dateStr] ?? {
            date: dateStr,
            machineRevenues: {},
            supplyLogs: [],
          };
          const recallLog: SupplyLogItem = {
            id: `rec-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            machineId,
            slotIndex,
            productName: logProductName,
            quantity: cleanRecallQty,
            unitPrice: oldUnitPrice,
            totalAmount: cleanRecallQty * oldUnitPrice,
            type: 'recall',
            memo: memoOverride || '새제품 교체 창고 회수',
            createdAt: Date.now(),
          };
          updatedRecord = {
            ...existingRecord,
            supplyLogs: [...existingRecord.supplyLogs, recallLog],
          };
          nextDailyRecords = {
            ...branch.dailyRecords,
            [dateStr]: updatedRecord,
          };
          toastText = `${machineId}번(${slotIndex}칸) ${logProductName} ${cleanRecallQty}개를 공용 창고로 회수하고 칸을 비웠습니다.`;
        } else {
          toastText = `${machineId}번(${slotIndex}칸)을 새 제품 입력 상태로 비웠습니다.`;
        }

        const latestOpen = getLatestOpenHistoryEntry(nextHistory);
        const fullLogMap = computeBranchSlotStockMap({
          ...branch,
          dailyRecords: nextDailyRecords,
        });
        const nextTopProductName = latestOpen ? latestOpen.productName : '';
        const nextTopQty = nextTopProductName
          ? getSlotStockFromLogs(fullLogMap, machineId, slotIndex, nextTopProductName)
          : 0;

        const nextMachines = branch.machines.map((m) => {
          if (m.id !== machineId) return m;
          updatedMachine = {
            ...m,
            slots: m.slots.map((s) =>
              s.slotIndex === slotIndex
                ? {
                    ...s,
                    productName: nextTopProductName,
                    slotAlias: latestOpen ? latestOpen.slotAlias || undefined : undefined,
                    quantity: nextTopQty,
                    unitPrice: latestOpen ? latestOpen.unitPrice : 0,
                    salePrice: latestOpen ? s.salePrice : 0,
                    productHistory: nextHistory,
                  }
                : s
            ),
          };
          return updatedMachine;
        });

        return {
          ...branch,
          machines: nextMachines,
          dailyRecords: nextDailyRecords,
        };
      })
    );

    if (user) {
      if (updatedMachine) syncMachineSlotsDoc(user.uid, updatedMachine, [slotIndex], storeId);
      if (updatedRecord) syncDailyLedgerDoc(user.uid, updatedRecord, storeId);
    }

    if (toastText) {
      showToast(toastText);
    }
  };

  const getNextSlotLogTimestamp = (logs: SupplyLogItem[]): number => {
    let maxTs = 0;
    for (const l of logs) {
      if (typeof l.createdAt === 'number' && Number.isFinite(l.createdAt) && l.createdAt > maxTs) {
        maxTs = l.createdAt;
      }
    }
    return Math.max(Date.now(), maxTs + 1);
  };

  const handleLockerDispenseSlot = (
    dateStr: string,
    machineId: number,
    slotIndex: number,
    timeSlot: SupplyTimeSlot = 'morning'
  ): { ok: boolean; error?: string; remaining?: number; productName?: string } => {
    const storeId = activeStoreIdRef.current;
    let updatedMachine: MachineConfig | null = null;
    let updatedRecord: DailyRecord | null = null;
    let result: { ok: boolean; error?: string; remaining?: number; productName?: string } = {
      ok: false,
      error: '칸 정보를 찾을 수 없습니다.',
    };

    updateAppState((prev) =>
      mutateActiveBranch(prev, (branch) => {
        const machine = branch.machines.find((m) => m.id === machineId);
        const slot = machine?.slots.find((s) => s.slotIndex === slotIndex);
        if (!machine || !slot) return branch;

        const stockMap = computeBranchSlotStockMap(branch, dateStr);
        const baseHistory = getSlotHistoryEntries(slot, machineId, branch.dailyRecords);
        const dateHistory = resolveSlotHistoryForDate(
          slot,
          machineId,
          branch.dailyRecords,
          dateStr
        );
        const oldName = normalizeProductName(dateHistory.productName || slot.productName);
        if (!oldName) {
          result = { ok: false, error: '현재 칸에 배출할 제품이 없습니다.' };
          return branch;
        }
        const currentQty = getSlotStockFromLogs(stockMap, machineId, slotIndex, oldName);
        if (currentQty < 1) {
          result = { ok: false, error: '현재 칸에 배출할 재고가 없습니다.' };
          return branch;
        }
        const oldUnitPrice = Math.max(
          0,
          Math.round(
            Number(dateHistory.unitPrice) ||
              Number(slot.unitPrice) ||
              lookupProductUnitPrice(oldName, prev) ||
              0
          )
        );
        const remainingAfter = Math.max(0, currentQty - 1);

        const existingRecord = branch.dailyRecords[dateStr] ?? {
          date: dateStr,
          machineRevenues: {},
          supplyLogs: [],
        };
        const dispenseLog: SupplyLogItem = {
          id: `dsp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          machineId,
          slotIndex,
          productName: oldName,
          quantity: 1,
          unitPrice: oldUnitPrice,
          totalAmount: oldUnitPrice,
          type: 'dispense',
          memo:
            remainingAfter <= 0
              ? LOCKER_DISPENSE_EMPTY_MEMOS[timeSlot]
              : `${LOCKER_DISPENSE_EMPTY_MEMOS[timeSlot]} (잔여 있음)`,
          createdAt: getNextSlotLogTimestamp(existingRecord.supplyLogs),
        };
        updatedRecord = {
          ...existingRecord,
          supplyLogs: [...existingRecord.supplyLogs, dispenseLog],
        };
        const nextDailyRecords = {
          ...branch.dailyRecords,
          [dateStr]: updatedRecord,
        };

        let nextHistory: SlotProductHistoryEntry[] = baseHistory;
        if (remainingAfter <= 0) {
          if (dateHistory.entry) {
            nextHistory = baseHistory.map((h) =>
              h.id === dateHistory.entry!.id ? { ...h, endDate: dateStr } : h
            );
          } else {
            nextHistory = baseHistory.map((h) =>
              !h.endDate &&
              normalizeProductName(h.productName).toLowerCase() === oldName.toLowerCase()
                ? { ...h, endDate: dateStr }
                : h
            );
            const hasClosedEntry = nextHistory.some(
              (h) =>
                h.endDate === dateStr &&
                normalizeProductName(h.productName).toLowerCase() === oldName.toLowerCase()
            );
            if (!hasClosedEntry) {
              nextHistory = [
                ...nextHistory,
                {
                  id: `hist-${dateStr}-${Date.now()}`,
                  startDate: dateStr,
                  endDate: dateStr,
                  productName: oldName,
                  unitPrice: oldUnitPrice,
                  parLevel: 1,
                },
              ].sort((a, b) => a.startDate.localeCompare(b.startDate));
            }
          }
        }

        const prevPickedHistory = slot.pickedHistory ?? {};
        const nextDayPicked = Math.max(
          0,
          Math.round(Number(prevPickedHistory[dateStr]) || 0) + 1
        );
        const nextPickedHistory = {
          ...prevPickedHistory,
          [dateStr]: nextDayPicked,
        };

        const fullLogMap = computeBranchSlotStockMap({
          ...branch,
          dailyRecords: nextDailyRecords,
        });
        const nextSlotQty =
          remainingAfter <= 0
            ? 0
            : getSlotStockFromLogs(fullLogMap, machineId, slotIndex, oldName);

        const nextMachines = branch.machines.map((m) => {
          if (m.id !== machineId) return m;
          updatedMachine = {
            ...m,
            slots: m.slots.map((s) =>
              s.slotIndex === slotIndex
                ? {
                    ...s,
                    productName: nextSlotQty <= 0 ? '' : oldName,
                    slotAlias: nextSlotQty <= 0 ? undefined : s.slotAlias,
                    quantity: nextSlotQty,
                    unitPrice: nextSlotQty <= 0 ? 0 : oldUnitPrice,
                    salePrice: nextSlotQty <= 0 ? 0 : s.salePrice,
                    todayPicked:
                      s.pickedDate === dateStr || !s.pickedDate ? nextDayPicked : s.todayPicked,
                    pickedDate: dateStr,
                    totalPicked: Math.max(0, Math.round(Number(s.totalPicked) || 0)) + 1,
                    pickedHistory: nextPickedHistory,
                    productHistory: nextHistory,
                  }
                : s
            ),
          };
          return updatedMachine;
        });

        result = { ok: true, remaining: nextSlotQty, productName: oldName };
        return {
          ...branch,
          machines: nextMachines,
          dailyRecords: nextDailyRecords,
        };
      })
    );

    if (user && result.ok) {
      if (updatedMachine) syncMachineSlotsDoc(user.uid, updatedMachine, [slotIndex], storeId);
      if (updatedRecord) syncDailyLedgerDoc(user.uid, updatedRecord, storeId);
    }
    return result;
  };

  const handleLockerSupplySlot = (
    dateStr: string,
    machineId: number,
    slotIndex: number,
    payload: { productName: string; slotAlias?: string; timeSlot?: SupplyTimeSlot }
  ): { ok: boolean; error?: string; productName?: string } => {
    const cleanName = normalizeProductName(payload.productName || '');
    const cleanAlias = (payload.slotAlias || '').trim();
    const timeSlot: SupplyTimeSlot = payload.timeSlot ?? 'morning';
    if (!cleanName) {
      return { ok: false, error: '제품명을 입력해주세요.' };
    }

    const storeId = activeStoreIdRef.current;
    let updatedMachine: MachineConfig | null = null;
    let updatedRecord: DailyRecord | null = null;
    let result: { ok: boolean; error?: string; productName?: string } = {
      ok: false,
      error: '칸 정보를 찾을 수 없습니다.',
    };

    updateAppState((prev) =>
      mutateActiveBranch(prev, (branch) => {
        const machine = branch.machines.find((m) => m.id === machineId);
        const slot = machine?.slots.find((s) => s.slotIndex === slotIndex);
        if (!machine || !slot) return branch;

        const unitPrice = Math.max(
          0,
          Math.round(Number(lookupProductUnitPrice(cleanName, prev)) || 0)
        );
        const existingRecord = branch.dailyRecords[dateStr] ?? {
          date: dateStr,
          machineRevenues: {},
          supplyLogs: [],
        };
        const supplyLog: SupplyLogItem = {
          id: `sup-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          machineId,
          slotIndex,
          productName: cleanName,
          quantity: 1,
          unitPrice,
          totalAmount: unitPrice,
          type: 'supply',
          memo: SUPPLY_SLOT_MEMOS[timeSlot],
          createdAt: getNextSlotLogTimestamp(existingRecord.supplyLogs),
        };
        updatedRecord = {
          ...existingRecord,
          supplyLogs: [...existingRecord.supplyLogs, supplyLog],
        };
        const nextDailyRecords = {
          ...branch.dailyRecords,
          [dateStr]: updatedRecord,
        };

        const baseHistory = getSlotHistoryEntries(slot, machineId, branch.dailyRecords);
        const closedHistory = baseHistory.map((h) =>
          !h.endDate ? { ...h, endDate: dateStr } : h
        );
        const nextEntry: SlotProductHistoryEntry = {
          id: `hist-${dateStr}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          startDate: dateStr,
          productName: cleanName,
          unitPrice,
          parLevel: 1,
          ...(cleanAlias ? { slotAlias: cleanAlias } : {}),
        };
        const nextHistory = [...closedHistory, nextEntry].sort((a, b) =>
          a.startDate.localeCompare(b.startDate)
        );

        const nextMachines = branch.machines.map((m) => {
          if (m.id !== machineId) return m;
          updatedMachine = {
            ...m,
            slots: m.slots.map((s) =>
              s.slotIndex === slotIndex
                ? {
                    ...s,
                    productName: cleanName,
                    slotAlias: cleanAlias || undefined,
                    quantity: 1,
                    parLevel: 1,
                    unitPrice,
                    productHistory: nextHistory,
                  }
                : s
            ),
          };
          return updatedMachine;
        });

        result = { ok: true, productName: cleanName };
        return {
          ...branch,
          machines: nextMachines,
          dailyRecords: nextDailyRecords,
        };
      })
    );

    if (user && result.ok) {
      if (updatedMachine) syncMachineSlotsDoc(user.uid, updatedMachine, [slotIndex], storeId);
      if (updatedRecord) syncDailyLedgerDoc(user.uid, updatedRecord, storeId);
    }
    return result;
  };

  const handleLockerExchangeSlot = (
    dateStr: string,
    machineId: number,
    slotIndex: number,
    payload: { newProductName: string; newSlotAlias?: string; timeSlot?: SupplyTimeSlot }
  ): { ok: boolean; error?: string; oldProductName?: string; recalledQty?: number; newProductName?: string } => {
    const cleanNewName = normalizeProductName(payload.newProductName || '');
    const cleanNewAlias = (payload.newSlotAlias || '').trim();
    const timeSlot: SupplyTimeSlot = payload.timeSlot ?? 'morning';
    if (!cleanNewName) {
      return { ok: false, error: '새 제품명을 입력해주세요.' };
    }

    const storeId = activeStoreIdRef.current;
    let updatedMachine: MachineConfig | null = null;
    let updatedRecord: DailyRecord | null = null;
    let result: {
      ok: boolean;
      error?: string;
      oldProductName?: string;
      recalledQty?: number;
      newProductName?: string;
    } = {
      ok: false,
      error: '칸 정보를 찾을 수 없습니다.',
    };

    updateAppState((prev) =>
      mutateActiveBranch(prev, (branch) => {
        const machine = branch.machines.find((m) => m.id === machineId);
        const slot = machine?.slots.find((s) => s.slotIndex === slotIndex);
        if (!machine || !slot) return branch;

        const stockMap = computeBranchSlotStockMap(branch, dateStr);
        const dateHistory = resolveSlotHistoryForDate(
          slot,
          machineId,
          branch.dailyRecords,
          dateStr
        );
        const oldName = normalizeProductName(dateHistory.productName || slot.productName);
        const oldQty = oldName
          ? getSlotStockFromLogs(stockMap, machineId, slotIndex, oldName)
          : Math.max(0, Math.round(Number(slot.quantity) || 0));
        const oldUnitPrice = Math.max(
          0,
          Math.round(
            Number(dateHistory.unitPrice) ||
              Number(slot.unitPrice) ||
              (oldName ? lookupProductUnitPrice(oldName, prev) || 0 : 0)
          )
        );
        const newUnitPrice = Math.max(
          0,
          Math.round(Number(lookupProductUnitPrice(cleanNewName, prev)) || 0)
        );

        const existingRecord = branch.dailyRecords[dateStr] ?? {
          date: dateStr,
          machineRevenues: {},
          supplyLogs: [],
        };
        const baseTs = getNextSlotLogTimestamp(existingRecord.supplyLogs);
        const newLogs: SupplyLogItem[] = [];
        if (oldName && oldQty > 0) {
          newLogs.push({
            id: `rec-${baseTs}-${Math.random().toString(36).slice(2, 6)}`,
            machineId,
            slotIndex,
            productName: oldName,
            quantity: oldQty,
            unitPrice: oldUnitPrice,
            totalAmount: oldQty * oldUnitPrice,
            type: 'recall',
            memo: `${LOCKER_RECALL_MEMOS[timeSlot]} 관물대 교환`,
            createdAt: baseTs,
          });
        }
        newLogs.push({
          id: `sup-${baseTs + 1}-${Math.random().toString(36).slice(2, 6)}`,
          machineId,
          slotIndex,
          productName: cleanNewName,
          quantity: 1,
          unitPrice: newUnitPrice,
          totalAmount: newUnitPrice,
          type: 'supply',
          memo: `${SUPPLY_SLOT_MEMOS[timeSlot]} 관물대 교환`,
          createdAt: baseTs + 1,
        });

        updatedRecord = {
          ...existingRecord,
          supplyLogs: [...existingRecord.supplyLogs, ...newLogs],
        };
        const nextDailyRecords = {
          ...branch.dailyRecords,
          [dateStr]: updatedRecord,
        };

        const baseHistory = getSlotHistoryEntries(slot, machineId, branch.dailyRecords);
        const closedHistory = baseHistory.map((h) =>
          !h.endDate ? { ...h, endDate: dateStr } : h
        );
        const nextEntry: SlotProductHistoryEntry = {
          id: `hist-${dateStr}-${baseTs + 1}-${Math.random().toString(36).slice(2, 5)}`,
          startDate: dateStr,
          productName: cleanNewName,
          unitPrice: newUnitPrice,
          parLevel: 1,
          ...(cleanNewAlias ? { slotAlias: cleanNewAlias } : {}),
        };
        const nextHistory = [...closedHistory, nextEntry].sort((a, b) =>
          a.startDate.localeCompare(b.startDate)
        );

        const nextMachines = branch.machines.map((m) => {
          if (m.id !== machineId) return m;
          updatedMachine = {
            ...m,
            slots: m.slots.map((s) =>
              s.slotIndex === slotIndex
                ? {
                    ...s,
                    productName: cleanNewName,
                    slotAlias: cleanNewAlias || undefined,
                    quantity: 1,
                    parLevel: 1,
                    unitPrice: newUnitPrice,
                    productHistory: nextHistory,
                  }
                : s
            ),
          };
          return updatedMachine;
        });

        result = {
          ok: true,
          oldProductName: oldName,
          recalledQty: oldQty,
          newProductName: cleanNewName,
        };
        return {
          ...branch,
          machines: nextMachines,
          dailyRecords: nextDailyRecords,
        };
      })
    );

    if (user && result.ok) {
      if (updatedMachine) syncMachineSlotsDoc(user.uid, updatedMachine, [slotIndex], storeId);
      if (updatedRecord) syncDailyLedgerDoc(user.uid, updatedRecord, storeId);
    }
    return result;
  };

  const handleClearSlotProductName = (
    dateStr: string,
    machineId: number,
    slotIndex: number,
    options: {
      mode: 'name-only' | 'reset-with-recall';
      clearAlias: boolean;
      recallQty?: number;
    }
  ) => {
    if (options.mode === 'reset-with-recall') {
      const storeId = activeStoreIdRef.current;
      const cleanRecallQty = Math.max(0, Math.round(Number(options.recallQty) || 0));
      let updatedMachine: MachineConfig | null = null;
      let updatedRecord: DailyRecord | null = null;
      let toastText = '';

      updateAppState((prev) =>
        mutateActiveBranch(prev, (branch) => {
          const machine = branch.machines.find((m) => m.id === machineId);
          const slot = machine?.slots.find((s) => s.slotIndex === slotIndex);
          if (!machine || !slot) return branch;

          const baseHistory = getSlotHistoryEntries(slot, machineId, branch.dailyRecords);
          const dateHistory = resolveSlotHistoryForDate(
            slot,
            machineId,
            branch.dailyRecords,
            dateStr
          );
          const oldName = normalizeProductName(dateHistory.productName || slot.productName);
          const oldUnitPrice = Math.max(
            0,
            Math.round(
              Number(dateHistory.unitPrice) ||
                Number(slot.unitPrice) ||
                (oldName ? lookupProductUnitPrice(oldName, prev) || 0 : 0)
            )
          );
          const logProductName = oldName || `${machineId}번(${slotIndex}칸) 기존 제품`;

          let nextHistory: SlotProductHistoryEntry[] = baseHistory;
          if (dateHistory.entry) {
            nextHistory = baseHistory.map((h) =>
              h.id === dateHistory.entry!.id ? { ...h, endDate: dateStr } : h
            );
          } else if (oldName) {
            nextHistory = [
              ...baseHistory,
              {
                id: `hist-${dateStr}-${Date.now()}`,
                startDate: dateStr,
                endDate: dateStr,
                productName: oldName,
                unitPrice: oldUnitPrice,
                parLevel: slot.parLevel,
              },
            ].sort((a, b) => a.startDate.localeCompare(b.startDate));
          }

          let nextDailyRecords = branch.dailyRecords;
          if (cleanRecallQty > 0) {
            const existingRecord = branch.dailyRecords[dateStr] ?? {
              date: dateStr,
              machineRevenues: {},
              supplyLogs: [],
            };
            const recallLog: SupplyLogItem = {
              id: `rec-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              machineId,
              slotIndex,
              productName: logProductName,
              quantity: cleanRecallQty,
              unitPrice: oldUnitPrice,
              totalAmount: cleanRecallQty * oldUnitPrice,
              type: 'recall',
              memo: '칸 초기화 창고 회수',
              createdAt: Date.now(),
            };
            updatedRecord = {
              ...existingRecord,
              supplyLogs: [...existingRecord.supplyLogs, recallLog],
            };
            nextDailyRecords = {
              ...branch.dailyRecords,
              [dateStr]: updatedRecord,
            };
            toastText = `${slotIndex}번 칸 ${logProductName} ${cleanRecallQty}개를 회수 처리하고 칸을 비웠습니다.`;
          } else {
            toastText = `${slotIndex}번 칸을 초기화하여 비웠습니다.`;
          }

          const latestOpen = getLatestOpenHistoryEntry(nextHistory);
          const fullLogMap = computeBranchSlotStockMap({
            ...branch,
            dailyRecords: nextDailyRecords,
          });
          const nextTopProductName = latestOpen ? latestOpen.productName : '';
          const nextTopQty = nextTopProductName
            ? getSlotStockFromLogs(fullLogMap, machineId, slotIndex, nextTopProductName)
            : 0;
          const preservedAlias = options.clearAlias
            ? undefined
            : (dateHistory.slotAlias || slot.slotAlias || '').trim() || undefined;

          const nextMachines = branch.machines.map((m) => {
            if (m.id !== machineId) return m;
            updatedMachine = {
              ...m,
              slots: m.slots.map((s) =>
                s.slotIndex === slotIndex
                  ? {
                      ...s,
                      productName: nextTopProductName,
                      slotAlias: latestOpen
                        ? latestOpen.slotAlias || preservedAlias
                        : preservedAlias,
                      quantity: nextTopQty,
                      unitPrice: latestOpen ? latestOpen.unitPrice : 0,
                      salePrice: latestOpen ? s.salePrice : 0,
                      productHistory: nextHistory,
                    }
                  : s
              ),
            };
            return updatedMachine;
          });

          return {
            ...branch,
            machines: nextMachines,
            dailyRecords: nextDailyRecords,
          };
        })
      );

      if (user) {
        if (updatedMachine) syncMachineSlotsDoc(user.uid, updatedMachine, [slotIndex], storeId);
        if (updatedRecord) syncDailyLedgerDoc(user.uid, updatedRecord, storeId);
      }
      showToast(toastText || `${slotIndex}번 칸을 비웠습니다.`);
      return;
    }

    // Mode: 'name-only' — removes typo productName and same-day active-cycle typo logs so it won't resurrect
    const storeId = activeStoreIdRef.current;
    let updatedMachine: MachineConfig | null = null;
    let updatedRecord: DailyRecord | null = null;
    let removedTypoLogsCount = 0;
    let clearedName = '';
    let hasEarlierCarryoverRemaining = false;

    updateAppState((prev) =>
      mutateActiveBranch(prev, (branch) => {
        const machine = branch.machines.find((m) => m.id === machineId);
        const slot = machine?.slots.find((s) => s.slotIndex === slotIndex);
        if (!machine || !slot) return branch;

        const baseHistory = getSlotHistoryEntries(slot, machineId, branch.dailyRecords);
        const dateHistory = resolveSlotHistoryForDate(
          slot,
          machineId,
          branch.dailyRecords,
          dateStr
        );
        clearedName = normalizeProductName(dateHistory.productName || slot.productName);
        const clearedKey = clearedName.toLowerCase();

        const existingRecord = branch.dailyRecords[dateStr];
        let nextDailyRecords = branch.dailyRecords;
        if (existingRecord && Array.isArray(existingRecord.supplyLogs)) {
          const logs = existingRecord.supplyLogs;
          let lastCycleResetIdx = -1;
          for (let i = logs.length - 1; i >= 0; i--) {
            const l = logs[i];
            if (
              l.machineId === machineId &&
              l.slotIndex === slotIndex &&
              (l.type === 'recall' || l.type === 'return')
            ) {
              lastCycleResetIdx = i;
              break;
            }
          }
          const placeholderKey = `${machineId}번(${slotIndex}칸) 제품`.toLowerCase();
          const remainingLogs = logs.filter((l, idx) => {
            if (idx <= lastCycleResetIdx) return true;
            if (l.machineId !== machineId || l.slotIndex !== slotIndex) return true;
            if (l.type === 'recall' || l.type === 'return') return true;
            const lk = normalizeProductName(l.productName).toLowerCase();
            if (!clearedKey || lk === clearedKey || lk === placeholderKey) {
              removedTypoLogsCount += 1;
              return false;
            }
            return true;
          });
          if (remainingLogs.length !== logs.length) {
            updatedRecord = {
              ...existingRecord,
              supplyLogs: remainingLogs,
            };
            nextDailyRecords = {
              ...branch.dailyRecords,
              [dateStr]: updatedRecord,
            };
          }
        }

        const nextHistory = baseHistory
          .filter(
            (h) =>
              !(
                h.startDate === dateStr &&
                (!clearedKey ||
                  normalizeProductName(h.productName).toLowerCase() === clearedKey)
              )
          )
          .map((h) =>
            h.startDate < dateStr &&
            (!h.endDate || h.endDate > dateStr) &&
            (!clearedKey ||
              normalizeProductName(h.productName).toLowerCase() === clearedKey)
              ? { ...h, endDate: dateStr }
              : h
          );

        const nextLogMap = computeBranchSlotStockMap({
          ...branch,
          dailyRecords: nextDailyRecords,
        });
        const remainingCarryoverQty = clearedName
          ? getSlotStockFromLogs(nextLogMap, machineId, slotIndex, clearedName)
          : 0;
        hasEarlierCarryoverRemaining =
          Boolean(dateHistory.startDate) &&
          dateHistory.startDate < dateStr &&
          remainingCarryoverQty > 0;

        const preservedAlias = options.clearAlias
          ? undefined
          : (dateHistory.slotAlias || slot.slotAlias || '').trim() || undefined;

        const nextMachines = branch.machines.map((m) => {
          if (m.id !== machineId) return m;
          updatedMachine = {
            ...m,
            slots: m.slots.map((s) =>
              s.slotIndex === slotIndex
                ? {
                    ...s,
                    productName: '',
                    slotAlias: preservedAlias,
                    quantity: hasEarlierCarryoverRemaining ? remainingCarryoverQty : 0,
                    unitPrice: 0,
                    productHistory: nextHistory,
                  }
                : s
            ),
          };
          return updatedMachine;
        });

        return {
          ...branch,
          machines: nextMachines,
          dailyRecords: nextDailyRecords,
        };
      })
    );

    if (user) {
      if (updatedMachine) syncMachineSlotsDoc(user.uid, updatedMachine, [slotIndex], storeId);
      if (updatedRecord) syncDailyLedgerDoc(user.uid, updatedRecord, storeId);
    }

    if (hasEarlierCarryoverRemaining) {
      showToast(
        `${slotIndex}번 칸은 전일 이월 재고가 남아 있어 [칸 초기화(회수 처리 후 비움)]을 권장합니다.`
      );
    } else if (removedTypoLogsCount > 0) {
      showToast(
        `${slotIndex}번 칸의 '${clearedName}' 제품명과 당일 오타 기록(${removedTypoLogsCount}건)을 비웠습니다.`
      );
    } else {
      showToast(`${slotIndex}번 칸의 제품명을 비웠습니다.`);
    }
  };

  const handleRemoveMixedProduct = (
    dateStr: string,
    machineId: number,
    slotIndex: number,
    productName: string
  ) => {
    const storeId = activeStoreIdRef.current;
    const cleanName = normalizeProductName(productName);
    if (!cleanName) return;
    const targetKey = cleanName.toLowerCase();
    let updatedRecord: DailyRecord | null = null;
    let recallQtyDone = 0;

    updateAppState((prev) =>
      mutateActiveBranch(prev, (branch) => {
        const stockMap = computeBranchSlotStockMap(branch, dateStr);
        const remainingStock = getSlotStockFromLogs(stockMap, machineId, slotIndex, cleanName);
        const existingRecord = branch.dailyRecords[dateStr] ?? {
          date: dateStr,
          machineRevenues: {},
          supplyLogs: [],
        };
        const logs = existingRecord.supplyLogs ?? [];
        const hasEarlierLogs = Object.entries(branch.dailyRecords).some(([d, rec]) => {
          if (d >= dateStr) return false;
          return (rec.supplyLogs || []).some(
            (l) =>
              l.machineId === machineId &&
              l.slotIndex === slotIndex &&
              Boolean(l.isMixed) &&
              normalizeProductName(l.productName).toLowerCase() === targetKey
          );
        });

        if (!hasEarlierLogs) {
          const filtered = logs.filter(
            (l) =>
              !(
                l.machineId === machineId &&
                l.slotIndex === slotIndex &&
                Boolean(l.isMixed) &&
                normalizeProductName(l.productName).toLowerCase() === targetKey
              )
          );
          if (filtered.length === logs.length) return branch;
          updatedRecord = { ...existingRecord, supplyLogs: filtered };
        } else {
          const unitPrice = lookupProductUnitPrice(cleanName, prev) ?? 0;
          recallQtyDone = Math.max(0, remainingStock);
          const recallLog: SupplyLogItem = {
            id: `mrec-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            machineId,
            slotIndex,
            productName: cleanName,
            quantity: recallQtyDone,
            unitPrice,
            totalAmount: recallQtyDone * unitPrice,
            type: 'recall',
            memo: '혼합 품목 제거 회수',
            isMixed: true,
            createdAt: Date.now(),
          };
          updatedRecord = {
            ...existingRecord,
            supplyLogs: [...logs, recallLog],
          };
        }

        return {
          ...branch,
          dailyRecords: {
            ...branch.dailyRecords,
            [dateStr]: updatedRecord!,
          },
        };
      })
    );

    if (user && updatedRecord) {
      syncDailyLedgerDoc(user.uid, updatedRecord, storeId);
    }
    showToast(
      recallQtyDone > 0
        ? `${slotIndex}번 칸 혼합 품목 '${cleanName}' ${recallQtyDone}개를 회수하고 제거했습니다.`
        : `${slotIndex}번 칸 혼합 품목 '${cleanName}'을 제거했습니다.`
    );
  };

  const handleAdjustMachineCount = (delta: number) => {
    const storeId = activeStoreIdRef.current;
    let addedMachine: MachineConfig | null = null;
    let removedMachineId: number | null = null;

    updateAppState((prev) =>
      mutateActiveBranch(prev, (branch) => {
        const currentLen = branch.machines.length;
        const nextLen = currentLen + delta;
        if (nextLen < 1 || nextLen > 100) return branch;

        if (delta > 0) {
          const nextId = currentLen + 1;
          addedMachine = {
            id: nextId,
            name: `${nextId}번`,
            active: true,
            type: 'single',
            slots: resizeMachineSlots([], 'single'),
          };
          return {
            ...branch,
            machines: [...branch.machines, addedMachine],
          };
        } else {
          removedMachineId = branch.machines[currentLen - 1].id;
          return {
            ...branch,
            machines: branch.machines.slice(0, currentLen - 1),
          };
        }
      })
    );

    if (user) {
      if (addedMachine) syncMachineDoc(user.uid, addedMachine, storeId);
      if (removedMachineId !== null) deleteMachineDoc(user.uid, removedMachineId, storeId);
    }
  };

  const handleAddPurchases = (items: Omit<PurchaseRecord, 'id' | 'createdAt'>[]) => {
    const nowIso = new Date().toISOString();
    const created: PurchaseRecord[] = items.map((item, idx) => {
      const resolved = resolvePurchaseAmounts(item);
      return {
        ...item,
        id: `pur-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 5)}`,
        productName: normalizeProductName(item.productName),
        quantity: resolved.quantity,
        unitPrice: resolved.unitPrice,
        supplyAmount: resolved.supplyAmount,
        vatAmount: resolved.vatAmount,
        totalAmount: resolved.totalAmount,
        vatIncluded: resolved.vatIncluded,
        ...(item.isLockerPool ? { isLockerPool: true } : {}),
        ...(item.isOpeningStock ? { isOpeningStock: true } : {}),
        createdAt: nowIso,
      };
    });

    const updatedMachinesToSync: Array<{ storeId: string; machine: MachineConfig }> = [];

    updateAppState((prev) => {
      const allStores = getAllStores(prev);
      const nextPurchases = [...prev.purchases, ...created];
      const tempState: AppState = { ...prev, purchases: nextPurchases };
      const activeId = prev.activeStoreId || allStores[0]?.id || 'primary';

      const priceLookup = new Map<string, number>();
      const poolKeySet = new Set<string>();
      for (const c of created) {
        const key = normalizeProductName(c.productName).toLowerCase();
        const effectivePrice = lookupProductUnitPrice(c.productName, tempState);
        if (effectivePrice !== null && effectivePrice > 0) {
          priceLookup.set(key, effectivePrice);
        }
        if (isProductLockerPool(c.productName, nextPurchases)) {
          poolKeySet.add(key);
        }
      }

      const nextStores: StoreBranch[] = allStores.map((branch) => {
        const nextMachines = branch.machines.map((m) => {
          let changed = false;
          const nextSlots = m.slots.map((s) => {
            const key = normalizeProductName(s.productName).toLowerCase();
            const newPrice = priceLookup.get(key);
            const isPool = poolKeySet.has(key);
            const slotNeedsPrice =
              newPrice !== undefined && newPrice > 0 && newPrice !== s.unitPrice;
            const nextHistory =
              isPool && newPrice !== undefined && newPrice > 0 && Array.isArray(s.productHistory)
                ? s.productHistory.map((h) =>
                    !h.endDate &&
                    normalizeProductName(h.productName).toLowerCase() === key &&
                    h.unitPrice !== newPrice
                      ? { ...h, unitPrice: newPrice }
                      : h
                  )
                : s.productHistory;
            const historyChanged =
              isPool && JSON.stringify(nextHistory) !== JSON.stringify(s.productHistory);

            if (slotNeedsPrice || historyChanged) {
              changed = true;
              return {
                ...s,
                ...(slotNeedsPrice ? { unitPrice: newPrice } : {}),
                ...(historyChanged ? { productHistory: nextHistory } : {}),
              };
            }
            return s;
          });
          if (changed) {
            const updated = { ...m, slots: nextSlots };
            updatedMachinesToSync.push({ storeId: branch.id, machine: updated });
            return updated;
          }
          return m;
        });
        return {
          ...branch,
          machines: nextMachines,
          purchases: nextPurchases,
        };
      });

      const activeBranch =
        nextStores.find((b) => b.id === activeId) ?? nextStores[0];

      return {
        ...prev,
        stores: nextStores,
        machines: activeBranch.machines,
        purchases: nextPurchases,
      };
    });

    if (user) {
      syncPurchasesBatch(user.uid, created);
      for (const entry of updatedMachinesToSync) {
        syncMachineDoc(user.uid, entry.machine, entry.storeId);
      }
    }

    showToast(
      `${created.length}건의 사입 내역이 공용 창고 보관 재고(부가세 포함 기준)에 등록되었습니다.`
    );
  };

  const handleUpdatePurchaseDate = (purchaseId: string, rawNextDate: string) => {
    const nextDate = rawNextDate.trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(nextDate)) {
      showToast('날짜는 YYYY-MM-DD 형식으로 입력해주세요.');
      return;
    }
    const [y, m, d] = nextDate.split('-').map(Number);
    const checkDate = new Date(y, m - 1, d);
    if (
      checkDate.getFullYear() !== y ||
      checkDate.getMonth() !== m - 1 ||
      checkDate.getDate() !== d
    ) {
      showToast('유효하지 않은 날짜입니다. 다시 확인해주세요.');
      return;
    }

    let updatedRecord: PurchaseRecord | null = null;
    let dateChanged = false;

    updateAppState((prev) => {
      const target = prev.purchases.find((p) => p.id === purchaseId);
      if (!target) return prev;
      if (target.date === nextDate) return prev;

      dateChanged = true;
      updatedRecord = { ...target, date: nextDate };
      const nextPurchases = prev.purchases.map((p) =>
        p.id === purchaseId ? (updatedRecord as PurchaseRecord) : p
      );
      const allStores = getAllStores(prev);
      const nextStores: StoreBranch[] = allStores.map((b) => ({
        ...b,
        purchases: nextPurchases,
      }));

      return {
        ...prev,
        purchases: nextPurchases,
        stores: nextStores,
      };
    });

    if (!dateChanged || !updatedRecord) return;

    if (user) {
      updatePurchasesBatch(user.uid, [updatedRecord]);
    }

    showToast(
      '날짜가 수정되었습니다. 재고·월별 집계 정합성을 위해 [로그 기준 재고 재계산]을 권장합니다.'
    );
  };

  const handleUpdatePurchaseDetails = (
    purchaseId: string,
    patch: { date?: string; productName?: string }
  ) => {
    const hasDate = patch.date !== undefined;
    const hasName = patch.productName !== undefined;
    const nextDate = hasDate ? (patch.date || '').trim() : undefined;
    const nextProductName = hasName ? (patch.productName || '').trim().slice(0, 100) : undefined;

    if (hasDate) {
      if (!nextDate || !/^\d{4}-\d{2}-\d{2}$/.test(nextDate)) {
        showToast('날짜는 YYYY-MM-DD 형식으로 입력해주세요.');
        return;
      }
      const [y, m, d] = nextDate.split('-').map(Number);
      const checkDate = new Date(y, m - 1, d);
      if (
        checkDate.getFullYear() !== y ||
        checkDate.getMonth() !== m - 1 ||
        checkDate.getDate() !== d
      ) {
        showToast('유효하지 않은 날짜입니다. 다시 확인해주세요.');
        return;
      }
    }

    if (hasName && !nextProductName) {
      showToast('제품명을 입력해주세요.');
      return;
    }

    let updatedRecord: PurchaseRecord | null = null;
    let dateChanged = false;
    let nameChanged = false;

    updateAppState((prev) => {
      const target = prev.purchases.find((p) => p.id === purchaseId);
      if (!target) return prev;
      const effDate = nextDate !== undefined ? nextDate : target.date;
      const effName = nextProductName !== undefined ? nextProductName : target.productName;
      if (effDate === target.date && effName === target.productName) return prev;

      dateChanged = effDate !== target.date;
      nameChanged = effName !== target.productName;
      updatedRecord = { ...target, date: effDate, productName: effName };

      const nextPurchases = prev.purchases.map((p) =>
        p.id === purchaseId ? (updatedRecord as PurchaseRecord) : p
      );
      const allStores = getAllStores(prev);
      const nextStores: StoreBranch[] = allStores.map((b) => ({
        ...b,
        purchases: nextPurchases,
      }));

      return {
        ...prev,
        purchases: nextPurchases,
        stores: nextStores,
      };
    });

    if ((!dateChanged && !nameChanged) || !updatedRecord) return;

    if (user) {
      updatePurchasesBatch(user.uid, [updatedRecord]);
    }

    if (nameChanged) {
      showToast(
        '제품명이 수정되었습니다. 재고·단가 정합성을 위해 [로그 기준 재고 재계산]을 권장합니다.'
      );
    } else {
      showToast(
        '날짜가 수정되었습니다. 재고·월별 집계 정합성을 위해 [로그 기준 재고 재계산]을 권장합니다.'
      );
    }
  };

  const handleDeletePurchase = (purchaseId: string) => {
    const updatedMachinesToSync: Array<{ storeId: string; machine: MachineConfig }> = [];

    updateAppState((prev) => {
      const target = prev.purchases.find((p) => p.id === purchaseId);
      const nextPurchases = prev.purchases.filter((p) => p.id !== purchaseId);
      const tempState: AppState = { ...prev, purchases: nextPurchases };
      const targetKey = target ? normalizeProductName(target.productName).toLowerCase() : '';
      const shouldRepricePool =
        Boolean(target && targetKey) &&
        (target!.isLockerPool === true ||
          isProductLockerPool(target!.productName, prev.purchases));
      const recalculatedPrice =
        shouldRepricePool && target
          ? lookupProductUnitPrice(target.productName, tempState)
          : null;

      const allStores = getAllStores(prev);
      const activeId = prev.activeStoreId || allStores[0]?.id || 'primary';
      const nextStores: StoreBranch[] = allStores.map((b) => {
        if (!shouldRepricePool || recalculatedPrice === null || recalculatedPrice <= 0) {
          return { ...b, purchases: nextPurchases };
        }
        const nextMachines = b.machines.map((m) => {
          let changed = false;
          const nextSlots = m.slots.map((s) => {
            const key = normalizeProductName(s.productName).toLowerCase();
            const slotNeeds = key === targetKey && s.unitPrice !== recalculatedPrice;
            const nextHistory = Array.isArray(s.productHistory)
              ? s.productHistory.map((h) =>
                  !h.endDate &&
                  normalizeProductName(h.productName).toLowerCase() === targetKey &&
                  h.unitPrice !== recalculatedPrice
                    ? { ...h, unitPrice: recalculatedPrice }
                    : h
                )
              : s.productHistory;
            const historyChanged =
              JSON.stringify(nextHistory) !== JSON.stringify(s.productHistory);
            if (!slotNeeds && !historyChanged) return s;
            changed = true;
            return {
              ...s,
              ...(slotNeeds ? { unitPrice: recalculatedPrice } : {}),
              productHistory: nextHistory,
            };
          });
          if (!changed) return m;
          const updated = { ...m, slots: nextSlots };
          updatedMachinesToSync.push({ storeId: b.id, machine: updated });
          return updated;
        });
        return {
          ...b,
          machines: nextMachines,
          purchases: nextPurchases,
        };
      });

      const activeBranch = nextStores.find((b) => b.id === activeId) ?? nextStores[0];
      return {
        ...prev,
        stores: nextStores,
        machines: activeBranch.machines,
        purchases: nextPurchases,
      };
    });
    if (user) {
      deletePurchaseDoc(user.uid, purchaseId);
      for (const entry of updatedMachinesToSync) {
        syncMachineDoc(user.uid, entry.machine, entry.storeId);
      }
    }
    showToast('공용 창고 사입 내역을 삭제했습니다.');
  };

  const handleDeleteInventoryProducts = (productNames: string[]) => {
    const targetKeys = new Set(
      productNames.map((n) => normalizeProductName(n).toLowerCase()).filter(Boolean)
    );
    if (targetKeys.size === 0) return;

    const deletedPurchaseIds: string[] = [];
    const updatedMachinesToSync: Array<{ storeId: string; machine: MachineConfig }> = [];
    const updatedLedgersToSync: Array<{ storeId: string; record: DailyRecord }> = [];

    updateAppState((prev) => {
      const nextPurchases = prev.purchases.filter((p) => {
        const key = normalizeProductName(p.productName).toLowerCase();
        if (targetKeys.has(key)) {
          deletedPurchaseIds.push(p.id);
          return false;
        }
        return true;
      });

      const allStores = getAllStores(prev);
      const activeId = prev.activeStoreId || allStores[0]?.id || 'primary';

      const nextStores: StoreBranch[] = allStores.map((branch) => {
        const nextMachines = branch.machines.map((m) => {
          let machineChanged = false;
          const nextSlots = m.slots.map((s) => {
            const key = normalizeProductName(s.productName).toLowerCase();
            if (!targetKeys.has(key)) return s;
            machineChanged = true;
            return {
              ...s,
              productName: '',
              quantity: 0,
              unitPrice: 0,
              todayPicked: 0,
              totalPicked: 0,
              pickedDate: '',
              pickedHistory: {},
            };
          });
          if (machineChanged) {
            const updated = { ...m, slots: nextSlots };
            updatedMachinesToSync.push({ storeId: branch.id, machine: updated });
            return updated;
          }
          return m;
        });

        const nextRecords: Record<string, DailyRecord> = {};
        for (const [dateKey, rec] of Object.entries(branch.dailyRecords)) {
          const filteredLogs = rec.supplyLogs.filter(
            (l) => !targetKeys.has(normalizeProductName(l.productName).toLowerCase())
          );
          if (filteredLogs.length !== rec.supplyLogs.length) {
            const updatedRec = { ...rec, supplyLogs: filteredLogs };
            nextRecords[dateKey] = updatedRec;
            updatedLedgersToSync.push({ storeId: branch.id, record: updatedRec });
          } else {
            nextRecords[dateKey] = rec;
          }
        }

        return {
          ...branch,
          machines: nextMachines,
          purchases: nextPurchases,
          dailyRecords: nextRecords,
        };
      });

      const activeBranch =
        nextStores.find((b) => b.id === activeId) ?? nextStores[0];

      return {
        ...prev,
        stores: nextStores,
        machines: activeBranch.machines,
        purchases: nextPurchases,
        dailyRecords: activeBranch.dailyRecords,
      };
    });

    if (user) {
      deletePurchasesBatch(user.uid, deletedPurchaseIds);
      for (const entry of updatedMachinesToSync) {
        syncMachineDoc(user.uid, entry.machine, entry.storeId);
      }
      for (const entry of updatedLedgersToSync) {
        syncDailyLedgerDoc(user.uid, entry.record, entry.storeId);
      }
    }

    showToast(`선택한 ${targetKeys.size}개 제품 및 관련 재고 내역을 전체 매장에서 삭제했습니다.`);
  };

  const handleEditInventoryProducts = (edits: InventoryProductEdit[]) => {
    if (edits.length === 0) return;

    const createdPurchases: PurchaseRecord[] = [];
    const updatedPurchasesMap = new Map<string, PurchaseRecord>();
    const deletedPurchaseIds = new Set<string>();
    const updatedMachinesToSync = new Map<string, { storeId: string; machine: MachineConfig }>();
    const updatedLedgersToSync = new Map<string, { storeId: string; record: DailyRecord }>();

    updateAppState((prev) => {
      const allStores = getAllStores(prev);
      const activeId = prev.activeStoreId || allStores[0]?.id || 'primary';
      let nextPurchases = [...prev.purchases];

      const workingStores = allStores.map((b) => ({
        ...b,
        machines: [...b.machines],
        dailyRecords: { ...b.dailyRecords },
      }));

      for (const edit of edits) {
        const origKey = normalizeProductName(edit.originalName).toLowerCase();
        const nextName = normalizeProductName(edit.nextName);
        if (!origKey || !nextName) continue;
        const nextUnitPrice = Math.max(0, Math.round(Number(edit.unitPrice) || 0));
        const targetWarehouseQty = Math.round(Number(edit.warehouseQty) || 0);

        // 1. Compute net supplied quantity across ALL stores (shared warehouse deductions)
        let totalSuppliedQty = 0;
        for (const branch of workingStores) {
          for (const rec of Object.values(branch.dailyRecords)) {
            for (const log of rec.supplyLogs) {
              if (log.type === 'dispense') continue;
              if (normalizeProductName(log.productName).toLowerCase() === origKey) {
                const sign = log.type === 'return' || log.type === 'recall' ? -1 : 1;
                totalSuppliedQty += sign * (Number(log.quantity) || 0);
              }
            }
          }
        }

        // 2. Rename & update VAT-inclusive unitPrice on matching shared purchases
        const matchedPurchaseIds = new Set<string>();
        let currentPurchasedQty = 0;
        nextPurchases = nextPurchases.map((p) => {
          if (normalizeProductName(p.productName).toLowerCase() !== origKey) return p;
          matchedPurchaseIds.add(p.id);
          const qty = Number(p.quantity) || 0;
          currentPurchasedQty += qty;
          const prevResolved = resolvePurchaseAmounts(p);
          const priceChanged = prevResolved.unitPrice !== nextUnitPrice;
          const totalAmount = priceChanged ? qty * nextUnitPrice : prevResolved.totalAmount;
          const supplyAmount = priceChanged
            ? Math.round(totalAmount / 1.1)
            : prevResolved.supplyAmount;
          const vatAmount = priceChanged
            ? Math.max(0, totalAmount - supplyAmount)
            : prevResolved.vatAmount;

          const updated: PurchaseRecord = {
            ...p,
            productName: nextName,
            unitPrice: nextUnitPrice,
            supplyAmount,
            vatAmount,
            totalAmount,
            vatIncluded: priceChanged ? true : prevResolved.vatIncluded,
          };
          updatedPurchasesMap.set(updated.id, updated);
          return updated;
        });

        // 3. Adjust shared warehouse quantity if user changed it
        const targetTotalPurchased = targetWarehouseQty + totalSuppliedQty;
        const qtyDelta = targetTotalPurchased - currentPurchasedQty;

        if (qtyDelta > 0) {
          const adjTotal = qtyDelta * nextUnitPrice;
          const adjSupply = Math.round(adjTotal / 1.1);
          const adjVat = Math.max(0, adjTotal - adjSupply);
          const adjPurchase: PurchaseRecord = {
            id: `pur-${Date.now()}-adj-${Math.random().toString(36).slice(2, 6)}`,
            date: getTodayStr(),
            productName: nextName,
            quantity: qtyDelta,
            unitPrice: nextUnitPrice,
            supplyAmount: adjSupply,
            vatAmount: adjVat,
            totalAmount: adjTotal,
            vatIncluded: true,
            supplier: edit.isAdjustment ? '재고 보정' : '재고 수정 보정',
            source: 'manual',
            memo: edit.isAdjustment
              ? `재고 오차 보정 (+${qtyDelta}개)`
              : '재고 수량 수정 (+)',
            ...(edit.isAdjustment ? { isOpeningStock: true } : {}),
            createdAt: new Date().toISOString(),
          };
          nextPurchases.push(adjPurchase);
          createdPurchases.push(adjPurchase);
        } else if (qtyDelta < 0) {
          let remainingToReduce = Math.abs(qtyDelta);
          const sortedMatching = nextPurchases
            .filter((p) => matchedPurchaseIds.has(p.id))
            .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));

          for (const target of sortedMatching) {
            if (remainingToReduce <= 0) break;
            const qty = Math.max(0, Math.round(Number(target.quantity) || 0));
            if (qty <= remainingToReduce) {
              remainingToReduce -= qty;
              deletedPurchaseIds.add(target.id);
              updatedPurchasesMap.delete(target.id);
              nextPurchases = nextPurchases.filter((p) => p.id !== target.id);
            } else {
              const reducedQty = qty - remainingToReduce;
              remainingToReduce = 0;
              nextPurchases = nextPurchases.map((p) => {
                if (p.id !== target.id) return p;
                const reducedTotal = reducedQty * nextUnitPrice;
                const reducedSupply = Math.round(reducedTotal / 1.1);
                const reducedVat = Math.max(0, reducedTotal - reducedSupply);
                const updated: PurchaseRecord = {
                  ...p,
                  quantity: reducedQty,
                  unitPrice: nextUnitPrice,
                  supplyAmount: reducedSupply,
                  vatAmount: reducedVat,
                  totalAmount: reducedTotal,
                  vatIncluded: true,
                };
                updatedPurchasesMap.set(updated.id, updated);
                return updated;
              });
            }
          }
        }

        // 4. Rename & update unitPrice across ALL stores' machine slots and supply logs
        for (const branch of workingStores) {
          branch.machines = branch.machines.map((m) => {
            let changed = false;
            const nextSlots = m.slots.map((s) => {
              const nameMatches = normalizeProductName(s.productName).toLowerCase() === origKey;
              const historyMatches =
                Array.isArray(s.productHistory) &&
                s.productHistory.some(
                  (h) => normalizeProductName(h.productName).toLowerCase() === origKey
                );
              if (!nameMatches && !historyMatches) return s;

              const nextProductHistory = Array.isArray(s.productHistory)
                ? s.productHistory.map((h) =>
                    normalizeProductName(h.productName).toLowerCase() === origKey
                      ? { ...h, productName: nextName, unitPrice: nextUnitPrice }
                      : h
                  )
                : s.productHistory;
              const historyUpdated =
                JSON.stringify(nextProductHistory) !== JSON.stringify(s.productHistory);

              if (
                (!nameMatches || (s.productName === nextName && s.unitPrice === nextUnitPrice)) &&
                !historyUpdated
              ) {
                return s;
              }
              changed = true;
              return {
                ...s,
                ...(nameMatches ? { productName: nextName, unitPrice: nextUnitPrice } : {}),
                productHistory: nextProductHistory,
              };
            });
            if (changed) {
              const updated = { ...m, slots: nextSlots };
              updatedMachinesToSync.set(`${branch.id}::${updated.id}`, {
                storeId: branch.id,
                machine: updated,
              });
              return updated;
            }
            return m;
          });

          for (const [dateKey, rec] of Object.entries(branch.dailyRecords)) {
            let logChanged = false;
            const nextLogs = rec.supplyLogs.map((l) => {
              if (normalizeProductName(l.productName).toLowerCase() !== origKey) return l;
              if (l.productName === nextName && l.unitPrice === nextUnitPrice) return l;
              logChanged = true;
              return {
                ...l,
                productName: nextName,
                unitPrice: nextUnitPrice,
                totalAmount: l.quantity * nextUnitPrice,
              };
            });
            if (logChanged) {
              const updatedRec = { ...rec, supplyLogs: nextLogs };
              branch.dailyRecords[dateKey] = updatedRec;
              updatedLedgersToSync.set(`${branch.id}::${dateKey}`, {
                storeId: branch.id,
                record: updatedRec,
              });
            }
          }
        }
      }

      const nextStores: StoreBranch[] = workingStores.map((b) => ({
        ...b,
        purchases: nextPurchases,
      }));
      const activeBranch =
        nextStores.find((b) => b.id === activeId) ?? nextStores[0];

      return {
        ...prev,
        stores: nextStores,
        machines: activeBranch.machines,
        purchases: nextPurchases,
        dailyRecords: activeBranch.dailyRecords,
      };
    });

    if (user) {
      if (createdPurchases.length > 0) {
        syncPurchasesBatch(user.uid, createdPurchases);
      }
      if (updatedPurchasesMap.size > 0) {
        updatePurchasesBatch(user.uid, Array.from(updatedPurchasesMap.values()));
      }
      if (deletedPurchaseIds.size > 0) {
        deletePurchasesBatch(user.uid, Array.from(deletedPurchaseIds));
      }
      for (const entry of updatedMachinesToSync.values()) {
        syncMachineDoc(user.uid, entry.machine, entry.storeId);
      }
      for (const entry of updatedLedgersToSync.values()) {
        syncDailyLedgerDoc(user.uid, entry.record, entry.storeId);
      }
    }

    showToast(`${edits.length}개 제품의 재고 정보를 수정했습니다.`);
  };

  const handleRecalculateInventoryFromLogs = () => {
    const machinesToSyncByStore = new Map<string, MachineConfig[]>();
    let correctedSlots = 0;
    let lowBadgeCount = 0;
    let negativeBadgeCount = 0;

    updateAppState((prev) => {
      const allStores = getAllStores(prev);
      const activeId = prev.activeStoreId || allStores[0]?.id || 'primary';

      const nextStores: StoreBranch[] = allStores.map((branch) => {
        const slotStockMap = computeBranchSlotStockMap(branch);
        const changedMachines: MachineConfig[] = [];

        const nextMachines = branch.machines.map((m) => {
          let machineChanged = false;
          const nextSlots = m.slots.map((s) => {
            const syncedHistory = syncSlotHistoryWithLogs(s, m.id, branch.dailyRecords);
            const rawLatestOpen = getLatestOpenHistoryEntry(syncedHistory);
            const nextProductName =
              syncedHistory.length > 0
                ? rawLatestOpen
                  ? rawLatestOpen.productName
                  : ''
                : s.productName;
            const isPoolProduct =
              Boolean(nextProductName.trim()) &&
              isProductLockerPool(nextProductName, prev.purchases);
            const poolAvgPrice = isPoolProduct
              ? lookupProductUnitPrice(nextProductName, prev)
              : null;
            const nextHistory =
              isPoolProduct && poolAvgPrice !== null && poolAvgPrice > 0 && rawLatestOpen
                ? syncedHistory.map((h) =>
                    h.id === rawLatestOpen.id ? { ...h, unitPrice: poolAvgPrice } : h
                  )
                : syncedHistory;
            const latestOpen = getLatestOpenHistoryEntry(nextHistory);
            const nextUnitPrice =
              isPoolProduct && poolAvgPrice !== null && poolAvgPrice > 0
                ? poolAvgPrice
                : nextHistory.length > 0
                  ? latestOpen
                    ? latestOpen.unitPrice
                    : 0
                  : s.unitPrice;
            const nextParLevel =
              latestOpen?.parLevel && latestOpen.parLevel > 0
                ? latestOpen.parLevel
                : s.parLevel;
            const nextSlotAlias =
              nextHistory.length > 0
                ? latestOpen
                  ? (latestOpen.slotAlias || '').trim()
                  : ''
                : (s.slotAlias || '').trim();
            const expectedQty = !nextProductName.trim()
              ? 0
              : getSlotStockFromLogs(slotStockMap, m.id, s.slotIndex, nextProductName);

            const historyChanged =
              JSON.stringify(nextHistory) !== JSON.stringify(s.productHistory ?? []);
            const slotChanged =
              expectedQty !== (s.quantity || 0) ||
              nextProductName !== s.productName ||
              nextUnitPrice !== s.unitPrice ||
              nextParLevel !== s.parLevel ||
              nextSlotAlias !== (s.slotAlias || '').trim() ||
              historyChanged;

            if (!slotChanged) {
              return s;
            }
            machineChanged = true;
            correctedSlots += 1;
            return {
              ...s,
              productName: nextProductName,
              slotAlias: nextSlotAlias || undefined,
              unitPrice: nextUnitPrice,
              quantity: expectedQty,
              parLevel: nextParLevel,
              productHistory: nextHistory,
            };
          });

          if (!machineChanged) return m;
          const updatedMachine = { ...m, slots: nextSlots };
          changedMachines.push(updatedMachine);
          return updatedMachine;
        });

        if (changedMachines.length > 0) {
          machinesToSyncByStore.set(branch.id, changedMachines);
        }

        return {
          ...branch,
          machines: nextMachines,
        };
      });

      if (correctedSlots === 0) {
        const evalProducts = computeInventorySummaries(prev).products;
        lowBadgeCount = evalProducts.filter((p) => getWarehouseStockAlert(p.warehouseQty).isLow).length;
        negativeBadgeCount = evalProducts.filter(
          (p) => getWarehouseStockAlert(p.warehouseQty).status === 'negative'
        ).length;
        return prev;
      }

      const activeBranch =
        nextStores.find((b) => b.id === activeId) ?? nextStores[0];

      const nextState: AppState = {
        ...prev,
        stores: nextStores,
        machines: activeBranch.machines,
      };
      const evalProducts = computeInventorySummaries(nextState).products;
      lowBadgeCount = evalProducts.filter((p) => getWarehouseStockAlert(p.warehouseQty).isLow).length;
      negativeBadgeCount = evalProducts.filter(
        (p) => getWarehouseStockAlert(p.warehouseQty).status === 'negative'
      ).length;

      return nextState;
    });

    if (user && machinesToSyncByStore.size > 0) {
      for (const [targetStoreId, list] of machinesToSyncByStore.entries()) {
        syncMachinesBatch(user.uid, list, targetStoreId);
      }
    }

    const badgeSummary = `창고 부족 ${lowBadgeCount}종${
      negativeBadgeCount > 0 ? ` · 마이너스 ${negativeBadgeCount}종` : ''
    }`;
    if (correctedSlots > 0) {
      showToast(
        `입출고 로그 기준으로 ${correctedSlots}개 슬롯과 경고 뱃지를 재계산해 동기화했습니다. (${badgeSummary})`
      );
    } else {
      showToast(
        `모든 매장의 제품 이력·재고·경고 뱃지가 입출고 로그와 일치합니다. (${badgeSummary})`
      );
    }
  };

  const handleQuickReplenishSlot = (
    dateStr: string,
    machineId: number,
    slotIndex: number,
    productName: string,
    quantity: number,
    unitPrice: number
  ) => {
    handleAddSupplyLog(dateStr, {
      machineId,
      slotIndex,
      productName,
      quantity,
      unitPrice,
      totalAmount: quantity * unitPrice,
      type: 'supply',
    });
  };

  const syncDispenseLogsForDelta = (
    existingLogs: SupplyLogItem[],
    machineId: number,
    slotIndex: number,
    productName: string,
    unitPrice: number,
    delta: number
  ): SupplyLogItem[] => {
    if (delta === 0) return existingLogs;
    const cleanName = normalizeProductName(productName) || `${machineId}번(${slotIndex}칸) 제품`;
    const nextLogs = [...existingLogs];

    if (delta > 0) {
      const autoLogIdx = nextLogs.findIndex(
        (l) =>
          l.type === 'dispense' &&
          l.machineId === machineId &&
          l.slotIndex === slotIndex &&
          l.id.startsWith('disp-pick-') &&
          normalizeProductName(l.productName).toLowerCase() === cleanName.toLowerCase()
      );
      if (autoLogIdx >= 0) {
        const target = nextLogs[autoLogIdx];
        const nextQty = target.quantity + delta;
        const price = target.unitPrice > 0 ? target.unitPrice : unitPrice;
        nextLogs[autoLogIdx] = {
          ...target,
          quantity: nextQty,
          unitPrice: price,
          totalAmount: nextQty * price,
        };
      } else {
        nextLogs.push({
          id: `disp-pick-${machineId}-${slotIndex}-${Date.now()}`,
          machineId,
          slotIndex,
          productName: cleanName,
          quantity: delta,
          unitPrice,
          totalAmount: delta * unitPrice,
          type: 'dispense',
          memo: '기계관리 뽑힘 연동',
          createdAt: Date.now(),
        });
      }
      return nextLogs;
    }

    let remaining = Math.abs(delta);
    const reversed: SupplyLogItem[] = [];
    for (let i = nextLogs.length - 1; i >= 0; i--) {
      const l = nextLogs[i];
      if (
        remaining > 0 &&
        l.type === 'dispense' &&
        l.machineId === machineId &&
        l.slotIndex === slotIndex
      ) {
        if (l.quantity <= remaining) {
          remaining -= l.quantity;
          continue;
        } else {
          const reduced = l.quantity - remaining;
          remaining = 0;
          reversed.push({
            ...l,
            quantity: reduced,
            totalAmount: reduced * l.unitPrice,
          });
          continue;
        }
      }
      reversed.push(l);
    }
    return reversed.reverse();
  };

  const handlePickSlot = (dateStr: string, machineId: number, slotIndex: number) => {
    const storeId = activeStoreIdRef.current;
    let updatedMachine: MachineConfig | null = null;
    let updatedRecord: DailyRecord | null = null;

    updateAppState((prev) =>
      mutateActiveBranch(prev, (branch) => {
        let pickedProductName = '';
        let pickedUnitPrice = 0;
        let didChange = false;

        const nextMachines = branch.machines.map((m) => {
          if (m.id !== machineId) return m;
          let changed = false;
          const nextSlots = m.slots.map((s) => {
            if (s.slotIndex !== slotIndex) return s;
            const metrics = getSlotLiveMetrics(s, dateStr);
            if (metrics.machineStock <= 0) return s;
            changed = true;
            didChange = true;
            pickedProductName = s.productName;
            pickedUnitPrice = metrics.unitPrice;
            const baseHistory =
              s.pickedHistory ??
              (s.pickedDate && s.todayPicked ? { [s.pickedDate]: s.todayPicked } : {});
            const nextTodayPicked = metrics.todayPicked + 1;
            return {
              ...s,
              quantity: Math.max(0, metrics.machineStock - 1),
              salePrice: metrics.salePrice,
              todayPicked: nextTodayPicked,
              totalPicked: metrics.totalPicked + 1,
              pickedDate: dateStr,
              pickedHistory: {
                ...baseHistory,
                [dateStr]: nextTodayPicked,
              },
            };
          });
          if (!changed) return m;
          updatedMachine = { ...m, slots: nextSlots };
          return updatedMachine;
        });

        if (!didChange) return branch;

        const existingRecord = branch.dailyRecords[dateStr] ?? {
          date: dateStr,
          machineRevenues: {},
          supplyLogs: [],
        };
        updatedRecord = {
          ...existingRecord,
          supplyLogs: syncDispenseLogsForDelta(
            existingRecord.supplyLogs,
            machineId,
            slotIndex,
            pickedProductName,
            pickedUnitPrice,
            1
          ),
        };

        return {
          ...branch,
          machines: nextMachines,
          dailyRecords: {
            ...branch.dailyRecords,
            [dateStr]: updatedRecord,
          },
        };
      })
    );

    if (user) {
      if (updatedMachine) syncMachineSlotsDoc(user.uid, updatedMachine, [slotIndex], storeId);
      if (updatedRecord) syncDailyLedgerDoc(user.uid, updatedRecord, storeId);
    }
  };

  const handleSetSlotTodayPicked = (
    dateStr: string,
    machineId: number,
    slotIndex: number,
    nextTodayPicked: number
  ) => {
    const storeId = activeStoreIdRef.current;
    let updatedMachine: MachineConfig | null = null;
    let updatedRecord: DailyRecord | null = null;

    updateAppState((prev) =>
      mutateActiveBranch(prev, (branch) => {
        let appliedDelta = 0;
        let pickedProductName = '';
        let pickedUnitPrice = 0;

        const nextMachines = branch.machines.map((m) => {
          if (m.id !== machineId) return m;
          const nextSlots = m.slots.map((s) => {
            if (s.slotIndex !== slotIndex) return s;
            const metrics = getSlotLiveMetrics(s, dateStr);
            const maxAllowed = metrics.todayPicked + metrics.machineStock;
            const clampedNext = Math.max(
              0,
              Math.min(maxAllowed, Math.round(Number(nextTodayPicked) || 0))
            );
            const delta = clampedNext - metrics.todayPicked;
            if (delta === 0) return s;

            appliedDelta = delta;
            pickedProductName = s.productName;
            pickedUnitPrice = metrics.unitPrice;
            const baseHistory =
              s.pickedHistory ??
              (s.pickedDate && s.todayPicked ? { [s.pickedDate]: s.todayPicked } : {});

            return {
              ...s,
              quantity: Math.max(0, metrics.machineStock - delta),
              salePrice: metrics.salePrice,
              todayPicked: clampedNext,
              totalPicked: Math.max(clampedNext, metrics.totalPicked + delta),
              pickedDate: dateStr,
              pickedHistory: {
                ...baseHistory,
                [dateStr]: clampedNext,
              },
            };
          });

          if (appliedDelta === 0) return m;
          updatedMachine = { ...m, slots: nextSlots };
          return updatedMachine;
        });

        if (appliedDelta === 0) return branch;

        const existingRecord = branch.dailyRecords[dateStr] ?? {
          date: dateStr,
          machineRevenues: {},
          supplyLogs: [],
        };
        updatedRecord = {
          ...existingRecord,
          supplyLogs: syncDispenseLogsForDelta(
            existingRecord.supplyLogs,
            machineId,
            slotIndex,
            pickedProductName,
            pickedUnitPrice,
            appliedDelta
          ),
        };

        return {
          ...branch,
          machines: nextMachines,
          dailyRecords: {
            ...branch.dailyRecords,
            [dateStr]: updatedRecord,
          },
        };
      })
    );

    if (user) {
      if (updatedMachine) syncMachineSlotsDoc(user.uid, updatedMachine, [slotIndex], storeId);
      if (updatedRecord) syncDailyLedgerDoc(user.uid, updatedRecord, storeId);
    }
  };

  const handleSetSlotTodaySupplied = (
    dateStr: string,
    machineId: number,
    slotIndex: number,
    nextTodaySupplied: number
  ) => {
    const storeId = activeStoreIdRef.current;
    let updatedMachine: MachineConfig | null = null;
    let updatedRecord: DailyRecord | null = null;
    let feedbackMsg = '';

    updateAppState((prev) => {
      const allStores = getAllStores(prev);
      const activeId = prev.activeStoreId || allStores[0]?.id || 'primary';
      const branch = allStores.find((b) => b.id === activeId) ?? allStores[0];
      const machine = branch?.machines.find((m) => m.id === machineId);
      const slot = machine?.slots.find((s) => s.slotIndex === slotIndex);
      if (!branch || !machine || !slot) return prev;

      const cleanName = normalizeProductName(slot.productName);
      const existingRecord = branch.dailyRecords[dateStr] ?? {
        date: dateStr,
        machineRevenues: {},
        supplyLogs: [],
      };

      const isSupplyLog = (l: SupplyLogItem) => !l.type || l.type === 'supply';
      const matchingLogs = existingRecord.supplyLogs.filter(
        (l) => l.machineId === machineId && l.slotIndex === slotIndex && isSupplyLog(l)
      );
      const prevSuppliedQty = matchingLogs.reduce(
        (sum, l) => sum + (Number(l.quantity) || 0),
        0
      );
      const targetQty = Math.max(0, Math.round(Number(nextTodaySupplied) || 0));
      let delta = targetQty - prevSuppliedQty;
      if (delta === 0) return prev;

      if (delta > 0) {
        if (!cleanName) {
          feedbackMsg = '먼저 제품명을 입력해 주세요.';
          return prev;
        }
        // Negative warehouse stock is allowed; shortages are resolved in [사입·재고관리].
      }

      const fallbackPrice = lookupProductUnitPrice(cleanName, prev) ?? 0;
      const effectivePrice =
        slot.unitPrice > 0
          ? slot.unitPrice
          : matchingLogs[matchingLogs.length - 1]?.unitPrice || fallbackPrice;

      let nextLogs = [...existingRecord.supplyLogs];
      let actualDelta = 0;

      if (delta > 0) {
        actualDelta = delta;
        let merged = false;
        for (let i = nextLogs.length - 1; i >= 0; i--) {
          const l = nextLogs[i];
          if (
            isSupplyLog(l) &&
            l.machineId === machineId &&
            l.slotIndex === slotIndex &&
            normalizeProductName(l.productName).toLowerCase() === cleanName.toLowerCase()
          ) {
            const newQty = l.quantity + delta;
            const logPrice = l.unitPrice > 0 ? l.unitPrice : effectivePrice;
            nextLogs[i] = {
              ...l,
              quantity: newQty,
              unitPrice: logPrice,
              totalAmount: newQty * logPrice,
            };
            merged = true;
            break;
          }
        }
        if (!merged) {
          nextLogs.push({
            id: `sup-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            machineId,
            slotIndex,
            productName: cleanName,
            quantity: delta,
            unitPrice: effectivePrice,
            totalAmount: delta * effectivePrice,
            type: 'supply',
            createdAt: Date.now(),
          });
        }
      } else {
        let remainingToReduce = Math.abs(delta);
        const updatedLogsReversed: SupplyLogItem[] = [];
        for (let i = nextLogs.length - 1; i >= 0; i--) {
          const l = nextLogs[i];
          if (
            remainingToReduce > 0 &&
            isSupplyLog(l) &&
            l.machineId === machineId &&
            l.slotIndex === slotIndex
          ) {
            if (l.quantity <= remainingToReduce) {
              remainingToReduce -= l.quantity;
              actualDelta -= l.quantity;
              continue;
            } else {
              const reduced = l.quantity - remainingToReduce;
              actualDelta -= remainingToReduce;
              remainingToReduce = 0;
              updatedLogsReversed.push({
                ...l,
                quantity: reduced,
                totalAmount: reduced * l.unitPrice,
              });
              continue;
            }
          }
          updatedLogsReversed.push(l);
        }
        nextLogs = updatedLogsReversed.reverse();
      }

      if (actualDelta === 0) return prev;

      updatedRecord = {
        ...existingRecord,
        supplyLogs: nextLogs,
      };

      return mutateActiveBranch(prev, (b) => {
        const nextMachines = b.machines.map((m) => {
          if (m.id !== machineId) return m;
          updatedMachine = {
            ...m,
            slots: m.slots.map((s) =>
              s.slotIndex === slotIndex
                ? {
                    ...s,
                    quantity: Math.max(0, (s.quantity || 0) + actualDelta),
                    unitPrice: s.unitPrice > 0 ? s.unitPrice : effectivePrice,
                  }
                : s
            ),
          };
          return updatedMachine;
        });

        return {
          ...b,
          machines: nextMachines,
          dailyRecords: {
            ...b.dailyRecords,
            [dateStr]: updatedRecord!,
          },
        };
      });
    });

    if (user) {
      if (updatedMachine) syncMachineSlotsDoc(user.uid, updatedMachine, [slotIndex], storeId);
      if (updatedRecord) syncDailyLedgerDoc(user.uid, updatedRecord, storeId);
    }

    if (feedbackMsg) {
      showToast(feedbackMsg);
    }
  };

  const handleExchangeSlotProduct = (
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
  ) => {
    const storeId = activeStoreIdRef.current;
    const cleanNew = normalizeProductName(payload.newProductName);
    const cleanSupplyQty = Math.max(0, Math.round(Number(payload.supplyQty) || 0));
    const cleanMemo = (payload.memo || '').trim().slice(0, 120);

    let updatedMachine: MachineConfig | null = null;
    let updatedRecord: DailyRecord | null = null;
    let toastText = '';

    updateAppState((prev) => {
      const allStores = getAllStores(prev);
      const activeId = prev.activeStoreId || allStores[0]?.id || 'primary';
      const branch = allStores.find((b) => b.id === activeId) ?? allStores[0];
      const machine = branch?.machines.find((m) => m.id === machineId);
      const slot = machine?.slots.find((s) => s.slotIndex === slotIndex);
      if (!branch || !machine || !slot) return prev;

      const oldName = normalizeProductName(slot.productName);
      const oldQty = Math.max(0, Math.round(Number(slot.quantity) || 0));
      const oldUnitPrice = Math.max(
        0,
        Math.round(Number(slot.unitPrice) || lookupProductUnitPrice(oldName, prev) || 0)
      );

      // Negative warehouse stock is allowed on product exchange; shortages are resolved in [사입·재고관리].

      const existingRecord = branch.dailyRecords[dateStr] ?? {
        date: dateStr,
        machineRevenues: {},
        supplyLogs: [],
      };
      const nextLogs: SupplyLogItem[] = [...existingRecord.supplyLogs];
      const uidSuffix = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

      // 1) Return remaining machine stock of the old product back to 보관 재고
      if (oldName && oldQty > 0) {
        nextLogs.push({
          id: `ret-${uidSuffix}`,
          machineId,
          slotIndex,
          productName: oldName,
          quantity: oldQty,
          unitPrice: oldUnitPrice,
          totalAmount: oldQty * oldUnitPrice,
          type: 'return',
          memo: cleanMemo || (cleanNew ? `제품교환 반납 (→ ${cleanNew})` : '기존 제품 회수 · 반납'),
          createdAt: Date.now(),
        });
      }

      const resolvedNewUnitPrice = cleanNew
        ? Math.max(
            0,
            Math.round(
              Number(payload.unitPrice) || lookupProductUnitPrice(cleanNew, prev) || 0
            )
          )
        : 0;
      const resolvedNewSalePrice = cleanNew
        ? Math.max(
            0,
            Math.round(
              Number(payload.salePrice) ||
                (resolvedNewUnitPrice > 0
                  ? Math.round((resolvedNewUnitPrice * 2) / 500) * 500
                  : 10000)
            )
          )
        : 0;

      // 2) Supply new product from 보관 재고 into the slot
      if (cleanNew && cleanSupplyQty > 0) {
        nextLogs.push({
          id: `sup-${uidSuffix}`,
          machineId,
          slotIndex,
          productName: cleanNew,
          quantity: cleanSupplyQty,
          unitPrice: resolvedNewUnitPrice,
          totalAmount: cleanSupplyQty * resolvedNewUnitPrice,
          type: 'supply',
          memo: cleanMemo || (oldName ? `제품교환 투입 (${oldName} →)` : '제품교환 투입'),
          createdAt: Date.now() + 1,
        });
      }

      updatedRecord = {
        ...existingRecord,
        supplyLogs: nextLogs,
      };

      if (!cleanNew) {
        toastText =
          oldQty > 0
            ? `${machineId}번(${slotIndex}칸) ${oldName} ${oldQty}개를 보관 재고로 반납하고 칸을 비웠습니다.`
            : `${machineId}번(${slotIndex}칸) 슬롯을 비웠습니다.`;
      } else {
        toastText =
          oldQty > 0
            ? `${machineId}번(${slotIndex}칸) ${oldName} ${oldQty}개 반납 후 ${cleanNew} ${cleanSupplyQty}개 세팅 완료`
            : `${machineId}번(${slotIndex}칸)에 ${cleanNew} ${cleanSupplyQty}개 세팅 완료`;
      }

      return mutateActiveBranch(prev, (b) => {
        const nextMachines = b.machines.map((m) => {
          if (m.id !== machineId) return m;
          updatedMachine = {
            ...m,
            slots: m.slots.map((s) => {
              if (s.slotIndex !== slotIndex) return s;
              const baseHistory = getSlotHistoryEntries(s, machineId, b.dailyRecords);
              const dateEntry = resolveSlotHistoryForDate(
                s,
                machineId,
                b.dailyRecords,
                dateStr
              ).entry;
              let nextHistory = dateEntry
                ? baseHistory.map((h) =>
                    h.id === dateEntry.id ? { ...h, endDate: dateStr } : h
                  )
                : baseHistory;
              if (cleanNew) {
                nextHistory = [
                  ...nextHistory,
                  {
                    id: `hist-${dateStr}-${Date.now()}`,
                    startDate: dateStr,
                    productName: cleanNew,
                    unitPrice: resolvedNewUnitPrice,
                    parLevel: s.parLevel,
                  },
                ].sort((a, b2) => a.startDate.localeCompare(b2.startDate));
              }
              return {
                ...s,
                productName: cleanNew,
                slotAlias: undefined,
                quantity: cleanNew ? cleanSupplyQty : 0,
                unitPrice: resolvedNewUnitPrice,
                salePrice: resolvedNewSalePrice,
                todayPicked: 0,
                totalPicked: 0,
                pickedDate: cleanNew ? dateStr : '',
                pickedHistory: {},
                productHistory: nextHistory,
              };
            }),
          };
          return updatedMachine;
        });

        return {
          ...b,
          machines: nextMachines,
          dailyRecords: {
            ...b.dailyRecords,
            [dateStr]: updatedRecord!,
          },
        };
      });
    });

    if (user) {
      if (updatedMachine) syncMachineSlotsDoc(user.uid, updatedMachine, [slotIndex], storeId);
      if (updatedRecord) syncDailyLedgerDoc(user.uid, updatedRecord, storeId);
    }

    if (toastText) {
      showToast(toastText);
    }
  };

  const handleResetSlot = (machineId: number, slotIndex: number) => {
    const storeId = activeStoreIdRef.current;
    let updatedMachine: MachineConfig | null = null;

    updateAppState((prev) =>
      mutateActiveBranch(prev, (branch) => ({
        ...branch,
        machines: branch.machines.map((m) => {
          if (m.id !== machineId) return m;
          updatedMachine = {
            ...m,
            slots: m.slots.map((s) =>
              s.slotIndex === slotIndex
                ? {
                    ...s,
                    productName: '',
                    slotAlias: undefined,
                    quantity: 0,
                    unitPrice: 0,
                    salePrice: 0,
                    todayPicked: 0,
                    totalPicked: 0,
                    pickedDate: '',
                    pickedHistory: {},
                    productHistory: [],
                  }
                : s
            ),
          };
          return updatedMachine;
        }),
      }))
    );

    if (user && updatedMachine) {
      syncMachineSlotsDoc(user.uid, updatedMachine, [slotIndex], storeId);
    }
    showToast(`${machineId}번 ${slotIndex}번 칸의 제품명과 수량을 초기화했습니다.`);
  };

  const handleResetMachineSlots = (machineId: number) => {
    const storeId = activeStoreIdRef.current;
    let updatedMachine: MachineConfig | null = null;

    updateAppState((prev) =>
      mutateActiveBranch(prev, (branch) => ({
        ...branch,
        machines: branch.machines.map((m) => {
          if (m.id !== machineId) return m;
          updatedMachine = {
            ...m,
            slots: m.slots.map((s) => ({
              ...s,
              productName: '',
              slotAlias: undefined,
              quantity: 0,
              unitPrice: 0,
              salePrice: 0,
              todayPicked: 0,
              totalPicked: 0,
              pickedDate: '',
              pickedHistory: {},
              productHistory: [],
            })),
          };
          return updatedMachine;
        }),
      }))
    );

    if (user && updatedMachine) {
      syncMachineDoc(user.uid, updatedMachine, storeId);
    }
    showToast(`${machineId}번 기계의 모든 칸 제품명과 수량을 초기화했습니다.`);
  };

  const handleUpdateDailyNote = (dateStr: string, note: string) => {
    const storeId = activeStoreIdRef.current;
    const cleanNote = note.slice(0, 300);
    let updatedRecord: DailyRecord | null = null;

    updateAppState((prev) =>
      mutateActiveBranch(prev, (branch) => {
        const existing = branch.dailyRecords[dateStr] ?? {
          date: dateStr,
          machineRevenues: {},
          supplyLogs: [],
        };
        updatedRecord = {
          ...existing,
          note: cleanNote,
        };
        return {
          ...branch,
          dailyRecords: {
            ...branch.dailyRecords,
            [dateStr]: updatedRecord,
          },
        };
      })
    );

    if (user && updatedRecord) {
      syncDailyLedgerDoc(user.uid, updatedRecord, storeId);
    }
  };

  const handleResetData = (mode: 'seed' | 'empty') => {
    const next = normalizeAppState(
      mode === 'seed' ? createInitialSeedState() : createEmptyState(),
      'primary'
    );
    activeStoreIdRef.current = 'primary';
    setState(next);
    persistLocal(next);
    if (user) {
      overwriteStoreInFirestore(user.uid, next);
    }
    setConfirmResetMode('none');
    showToast(
      mode === 'seed'
        ? '샘플 매장 데이터를 불러왔습니다.'
        : '빈 장부로 초기화했습니다.'
    );
  };

  if (isLoading || !state) {
    return (
      <div className="min-h-screen bg-slate-50">
        <div className="h-16 bg-white border-b border-slate-200" />
        <main className="max-w-[1440px] mx-auto px-6 py-8 space-y-6">
          <div className="h-8 w-56 bg-slate-200 rounded animate-pulse" />
          <div className="grid grid-cols-4 gap-4">
            <div className="h-28 bg-white border border-slate-200 rounded-xl animate-pulse" />
            <div className="h-28 bg-white border border-slate-200 rounded-xl animate-pulse" />
            <div className="h-28 bg-white border border-slate-200 rounded-xl animate-pulse" />
            <div className="h-28 bg-white border border-slate-200 rounded-xl animate-pulse" />
          </div>
          <div className="h-[520px] bg-white border border-slate-200 rounded-xl animate-pulse" />
        </main>
      </div>
    );
  }

  const allStores = getAllStores(state);
  const currentStoreId = state.activeStoreId || allStores[0]?.id || 'primary';

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      <TopBar
        activeTab={activeTab}
        stores={allStores}
        activeStoreId={currentStoreId}
        activeStoreName={state.storeName}
        onSelectStore={handleSelectStore}
        onAddStore={handleAddStore}
        onRenameStore={handleRenameStore}
        onDeleteStore={handleDeleteStore}
        onNavigate={handleNavigate}
        onQuickScan={handleQuickScan}
      />

      {/* Cloud Sync & Auth Bar (below header to keep Top Bar clean) */}
      <div className="bg-white border-b border-slate-200">
        <div className="max-w-[1440px] mx-auto px-6 py-2 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2 text-slate-600">
            {user ? (
              <>
                <Cloud className="w-3.5 h-3.5 text-emerald-600" />
                <span>
                  Firestore 클라우드 동기화 {cloudSynced ? '연결됨' : '동기화 중'}
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-medium text-slate-800">{user.email}</span>
              </>
            ) : (
              <>
                <CloudOff className="w-3.5 h-3.5 text-slate-400" />
                <span>
                  로컬 저장 모드 · Google 계정으로 로그인하면 클라우드(Firestore)에 실시간 동기화됩니다.
                </span>
              </>
            )}
          </div>

          <div>
            {user ? (
              <button
                type="button"
                onClick={handleSignOut}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-md transition-colors cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>로그아웃</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={!authReady || authBusy}
                onClick={handleGoogleSignIn}
                className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-md transition-colors disabled:opacity-50 cursor-pointer"
              >
                <Cloud className="w-3.5 h-3.5" />
                <span>{authBusy ? '로그인 중...' : 'Google 로그인 · 클라우드 동기화'}</span>
              </button>
            )}
          </div>
        </div>
      </div>

      <main className="flex-1 max-w-[1440px] w-full mx-auto px-6 py-8">
        {activeTab === 'diary' && (
          <MonthlyDiaryView
            state={state}
            yearMonth={currentYearMonth}
            onChangeMonth={setCurrentYearMonth}
            onSelectDate={handleSelectDate}
            onOpenInventoryForDate={handleOpenInventoryForDate}
          />
        )}

        {activeTab === 'day-detail' && (
          <DailyDetailView
            state={state}
            dateStr={selectedDate}
            onBackToDiary={() => setActiveTab('diary')}
            onSelectDate={handleSelectDate}
            onUpdateMachineRevenue={handleUpdateMachineRevenue}
            onBulkUpdateMachineRevenues={handleBulkUpdateMachineRevenues}
            onChangeMachineType={handleChangeMachineType}
            onUpdateSlotParLevel={handleUpdateSlotParLevel}
            onSyncSlotDailyEntry={handleSyncSlotDailyEntry}
            onRecallSlotToWarehouse={handleRecallSlotToWarehouse}
            onLockerDispenseSlot={handleLockerDispenseSlot}
            onLockerSupplySlot={handleLockerSupplySlot}
            onLockerExchangeSlot={handleLockerExchangeSlot}
            onClearSlotProductName={handleClearSlotProductName}
            onRemoveMixedProduct={handleRemoveMixedProduct}
            onDeleteSupplyLog={handleDeleteSupplyLog}
            onResetDayAmounts={handleResetDailyRevenueAndSupply}
            onUpdateDailyNote={handleUpdateDailyNote}
            onOpenInventoryForDate={handleOpenInventoryForDate}
          />
        )}

        {activeTab === 'machines' && (
          <MachinesView
            key={currentStoreId}
            state={state}
            onUpdateMachine={handleUpdateMachine}
            onChangeMachineType={handleChangeMachineType}
            onAdjustMachineCount={handleAdjustMachineCount}
            onResetMachineSlots={handleResetMachineSlots}
            onSyncSlotDailyEntry={handleSyncSlotDailyEntry}
            onRecallSlotToWarehouse={handleRecallSlotToWarehouse}
          />
        )}

        {activeTab === 'inventory' && (
          <InventoryView
            state={state}
            focusedDate={inventoryFocusedDate}
            initialInputMode={inventoryInputMode}
            onClearFocusedDate={() => setInventoryFocusedDate('')}
            onChangeFocusedDate={(d) => setInventoryFocusedDate(d)}
            onAddPurchases={handleAddPurchases}
            onUpdatePurchaseDate={handleUpdatePurchaseDate}
            onUpdatePurchaseDetails={handleUpdatePurchaseDetails}
            onDeletePurchase={handleDeletePurchase}
            onEditInventoryProducts={handleEditInventoryProducts}
            onDeleteInventoryProducts={handleDeleteInventoryProducts}
            onRecalculateInventoryFromLogs={handleRecalculateInventoryFromLogs}
          />
        )}

        {activeTab === 'analytics' && (
          <AnalyticsView
            state={state}
            yearMonth={currentYearMonth}
            onChangeMonth={setCurrentYearMonth}
            onQuickReplenishSlot={handleQuickReplenishSlot}
          />
        )}
      </main>

      {/* Quiet Editorial Footer with Active Store Name & Data Controls */}
      <footer className="border-t border-slate-200 bg-white mt-12">
        <div className="max-w-[1440px] mx-auto px-6 py-4 flex flex-wrap items-center justify-between gap-4 text-xs text-slate-500">
          <div className="flex items-center gap-2">
            <span className="shrink-0">현재 매장명:</span>
            <div className="w-48">
              <ImeTextInput
                key={currentStoreId}
                value={state.storeName}
                onChangeValue={(nextName) => {
                  const clean = nextName.trim();
                  if (!clean) return;
                  const display = nextName.slice(0, 80);
                  updateAppState((prev) => {
                    const stores = getAllStores(prev).map((b) =>
                      b.id === currentStoreId ? { ...b, name: display } : b
                    );
                    return { ...prev, storeName: display, stores };
                  });
                  if (user) {
                    syncStoreName(user.uid, clean, currentStoreId);
                  }
                }}
                ariaLabel="현재 매장명"
                className="w-full px-2 py-1 text-xs font-medium text-slate-800 bg-slate-50 border border-slate-200 rounded focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          </div>

          <div className="flex items-center gap-3">
            {confirmResetMode === 'none' ? (
              <>
                <button
                  type="button"
                  onClick={() => setConfirmResetMode('seed')}
                  className="hover:text-slate-900 hover:underline cursor-pointer"
                >
                  샘플 데이터 복원
                </button>
                <span aria-hidden="true">·</span>
                <button
                  type="button"
                  onClick={() => setConfirmResetMode('empty')}
                  className="hover:text-rose-700 hover:underline cursor-pointer"
                >
                  빈 장부로 초기화
                </button>
              </>
            ) : (
              <div className="flex items-center gap-2">
                <span className="text-rose-700 font-medium">
                  {confirmResetMode === 'seed'
                    ? '기본 샘플 데이터로 덮어쓸까요?'
                    : '모든 매장 및 사입/매출 기록을 비울까요?'}
                </span>
                <button
                  type="button"
                  onClick={() => handleResetData(confirmResetMode)}
                  className="px-2.5 py-1 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded cursor-pointer"
                >
                  확인
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmResetMode('none')}
                  className="px-2.5 py-1 text-xs font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 rounded cursor-pointer"
                >
                  취소
                </button>
              </div>
            )}
          </div>
        </div>
      </footer>

      {/* Toast Notification / Subtle Auto-Saved Indicator */}
      {toastMessage ? (
        <div
          role="status"
          className="fixed bottom-6 right-6 z-50 px-4 py-2.5 bg-slate-900 text-white text-xs font-medium rounded-lg shadow-lg"
        >
          {toastMessage}
        </div>
      ) : (
        autoSavedVisible && (
          <div
            role="status"
            aria-live="polite"
            className="fixed bottom-5 right-5 z-50 px-2.5 py-1 bg-slate-900/90 text-white text-[11px] font-medium rounded-md shadow-sm pointer-events-none"
          >
            자동 저장됨
          </div>
        )
      )}
    </div>
  );
}
