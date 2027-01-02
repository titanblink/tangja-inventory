import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import type {
  AppState,
  DailyRecord,
  MachineConfig,
  PurchaseRecord,
  StoreBranch,
} from '../types';
import { getAllStores, normalizeAppState, resolvePurchaseAmounts } from '../utils/calculations';

const purchaseFsStoreMap = new Map<string, string>();

function toFirestoreStoreId(uid: string, localStoreId = 'primary'): string {
  if (!localStoreId || localStoreId === 'primary' || localStoreId === uid) {
    return uid;
  }
  return `${uid}__${localStoreId}`;
}

function fromFirestoreStoreId(uid: string, fsStoreId: string): string {
  if (fsStoreId === uid) return 'primary';
  const prefix = `${uid}__`;
  return fsStoreId.startsWith(prefix) ? fsStoreId.slice(prefix.length) : fsStoreId;
}

function sanitizeSlot(s: MachineConfig['slots'][number]) {
  const cleanHistory: Record<string, number> = {};
  if (s.pickedHistory && typeof s.pickedHistory === 'object') {
    for (const [k, v] of Object.entries(s.pickedHistory)) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(k)) {
        const val = Math.max(0, Math.round(Number(v) || 0));
        if (val > 0) {
          cleanHistory[k] = val;
        }
      }
    }
  }
  const hasExplicitProductHistory = Array.isArray(s.productHistory);
  const cleanProductHistory = hasExplicitProductHistory
    ? s.productHistory!
        .filter(
          (h) =>
            h &&
            typeof h.startDate === 'string' &&
            /^\d{4}-\d{2}-\d{2}$/.test(h.startDate)
        )
        .slice(-50)
        .map((h) => ({
          id: String(h.id || `hist-${h.startDate}`).slice(0, 64),
          startDate: h.startDate,
          ...(h.endDate && /^\d{4}-\d{2}-\d{2}$/.test(h.endDate)
            ? { endDate: h.endDate }
            : {}),
          productName: String(h.productName || '').slice(0, 100),
          unitPrice: Math.max(0, Math.round(Number(h.unitPrice) || 0)),
          ...(h.parLevel !== undefined
            ? { parLevel: Math.max(0, Math.round(Number(h.parLevel) || 0)) }
            : {}),
          ...(h.slotAlias && String(h.slotAlias).trim()
            ? { slotAlias: String(h.slotAlias).trim().slice(0, 60) }
            : {}),
        }))
    : undefined;
  const cleanAlias =
    typeof s.slotAlias === 'string' && s.slotAlias.trim()
      ? s.slotAlias.trim().slice(0, 60)
      : '';
  return {
    slotIndex: Math.round(Number(s.slotIndex) || 1),
    productName: String(s.productName || '').slice(0, 100),
    quantity: Math.max(0, Math.round(Number(s.quantity) || 0)),
    unitPrice: Math.max(0, Math.round(Number(s.unitPrice) || 0)),
    parLevel: Math.max(0, Math.round(Number(s.parLevel) || 0)),
    salePrice: Math.max(0, Math.round(Number(s.salePrice) || 0)),
    totalPicked: Math.max(0, Math.round(Number(s.totalPicked) || 0)),
    todayPicked: Math.max(0, Math.round(Number(s.todayPicked) || 0)),
    pickedDate: String(s.pickedDate || '').slice(0, 10),
    pickedHistory: cleanHistory,
    ...(cleanAlias ? { slotAlias: cleanAlias } : {}),
    ...(cleanProductHistory !== undefined ? { productHistory: cleanProductHistory } : {}),
  };
}

function sanitizeMachinePayload(uid: string, machine: MachineConfig) {
  return {
    ownerId: uid,
    machineId: Math.round(machine.id),
    name: (machine.name || `${machine.id}번`).trim().slice(0, 80),
    active: Boolean(machine.active),
    type: machine.type,
    slots: machine.slots.slice(0, 40).map(sanitizeSlot),
    updatedAt: serverTimestamp(),
  };
}

function sanitizePurchasePayload(uid: string, purchase: PurchaseRecord) {
  const resolved = resolvePurchaseAmounts(purchase);
  return {
    ownerId: uid,
    date: purchase.date,
    productName: purchase.productName.trim().slice(0, 100),
    quantity: Math.max(1, resolved.quantity || 1),
    unitPrice: Math.max(0, resolved.unitPrice),
    supplyAmount: Math.max(0, resolved.supplyAmount),
    vatAmount: Math.max(0, resolved.vatAmount),
    totalAmount: Math.max(0, resolved.totalAmount),
    vatIncluded: Boolean(resolved.vatIncluded),
    supplier: (purchase.supplier || '').trim().slice(0, 100),
    source: purchase.source,
    memo: (purchase.memo || '').trim().slice(0, 200),
    isLockerPool: Boolean(purchase.isLockerPool),
    isOpeningStock: Boolean(purchase.isOpeningStock),
    createdAt: serverTimestamp(),
  };
}

function sanitizeDailyLedgerPayload(uid: string, record: DailyRecord) {
  const cleanRevenues: Record<string, number> = {};
  for (const [key, val] of Object.entries(record.machineRevenues || {})) {
    const num = Math.max(0, Math.round(Number(val) || 0));
    if (num > 0) {
      cleanRevenues[String(key)] = num;
    }
  }
  const cleanLogs = (record.supplyLogs || []).slice(0, 500).map((log) => ({
    id: String(log.id),
    machineId: Math.round(Number(log.machineId) || 1),
    slotIndex: Math.round(Number(log.slotIndex) || 1),
    productName: String(log.productName || '').slice(0, 100),
    quantity: Math.max(0, Math.round(Number(log.quantity) || 0)),
    unitPrice: Math.max(0, Math.round(Number(log.unitPrice) || 0)),
    totalAmount: Math.max(0, Math.round(Number(log.totalAmount) || 0)),
    type:
      log.type === 'return'
        ? 'return'
        : log.type === 'recall'
          ? 'recall'
          : log.type === 'initial'
            ? 'initial'
            : log.type === 'dispense'
              ? 'dispense'
              : 'supply',
    memo: (log.memo || '').trim().slice(0, 200),
    ...(typeof log.createdAt === 'number' && Number.isFinite(log.createdAt) && log.createdAt > 0
      ? { createdAt: Math.round(log.createdAt) }
      : {}),
    ...(log.isMixed ? { isMixed: true } : {}),
  }));

  return {
    ownerId: uid,
    date: record.date,
    machineRevenues: cleanRevenues,
    supplyLogs: cleanLogs,
    note: (record.note || '').trim().slice(0, 300),
    updatedAt: serverTimestamp(),
  };
}

async function clearStoreSubcollections(
  uid: string,
  fsStoreId: string,
  includePurchases: boolean
) {
  const tasks = [
    getDocs(query(collection(db, 'stores', fsStoreId, 'machines'), where('ownerId', '==', uid))),
    getDocs(query(collection(db, 'stores', fsStoreId, 'dailyLedgers'), where('ownerId', '==', uid))),
  ];
  if (includePurchases) {
    tasks.push(
      getDocs(query(collection(db, 'stores', fsStoreId, 'purchases'), where('ownerId', '==', uid)))
    );
  }
  const results = await Promise.all(tasks);
  const batchDelete = writeBatch(db);
  for (const snap of results) {
    snap.forEach((d) => batchDelete.delete(d.ref));
  }
  await batchDelete.commit();
}

/**
 * Ensures the signed-in user's primary store document exists in Firestore.
 * If brand new, seeds Firestore with the provided local state.
 */
export async function ensureStoreInFirestore(
  uid: string,
  initialState: AppState
): Promise<void> {
  const storePath = `stores/${uid}`;
  const storeRef = doc(db, 'stores', uid);
  let snap;
  try {
    snap = await getDoc(storeRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, storePath);
  }

  if (snap.exists()) {
    return;
  }

  await overwriteStoreInFirestore(uid, initialState);
}

export async function overwriteStoreInFirestore(
  uid: string,
  targetState: AppState
): Promise<void> {
  const allStores = getAllStores(targetState);
  const primaryBranch = allStores.find((s) => s.id === 'primary') ?? allStores[0];

  // 1. Delete any secondary store docs first (including their purchases)
  try {
    const ownedStoresSnap = await getDocs(
      query(collection(db, 'stores'), where('ownerId', '==', uid))
    );
    for (const storeDoc of ownedStoresSnap.docs) {
      if (storeDoc.id !== uid) {
        await clearStoreSubcollections(uid, storeDoc.id, true);
        await deleteDoc(storeDoc.ref);
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `stores`);
  }

  // 2. Ensure primary store exists & clear its subcollections
  const primaryRef = doc(db, 'stores', uid);
  try {
    const existingStore = await getDoc(primaryRef);
    const primaryName = (primaryBranch?.name || '스타크레인 1호점').trim().slice(0, 80);
    if (!existingStore.exists()) {
      await setDoc(primaryRef, {
        ownerId: uid,
        storeName: primaryName,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(primaryRef, {
        storeName: primaryName,
        updatedAt: serverTimestamp(),
      });
    }
    await clearStoreSubcollections(uid, uid, true);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `stores/${uid}`);
  }

  // 3. Write each store's own machines and dailyLedgers, and write shared warehouse purchases to primary store
  try {
    for (const branch of allStores) {
      const fsStoreId = branch.id === primaryBranch.id ? uid : toFirestoreStoreId(uid, branch.id);
      if (fsStoreId !== uid) {
        await setDoc(doc(db, 'stores', fsStoreId), {
          ownerId: uid,
          storeName: (branch.name || '새 매장').trim().slice(0, 80),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      const batch = writeBatch(db);
      for (const m of branch.machines) {
        batch.set(
          doc(db, 'stores', fsStoreId, 'machines', String(m.id)),
          sanitizeMachinePayload(uid, m)
        );
      }
      for (const rec of Object.values(branch.dailyRecords)) {
        batch.set(
          doc(db, 'stores', fsStoreId, 'dailyLedgers', rec.date),
          sanitizeDailyLedgerPayload(uid, rec)
        );
      }
      if (fsStoreId === uid) {
        for (const p of targetState.purchases) {
          purchaseFsStoreMap.set(p.id, uid);
          batch.set(
            doc(db, 'stores', uid, 'purchases', p.id),
            sanitizePurchasePayload(uid, p)
          );
        }
      }
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `stores/${uid}`);
  }
}

export function subscribeStoreFromFirestore(
  uid: string,
  getPreferredStoreId: () => string,
  onUpdate: (nextState: AppState) => void
): () => void {
  const storeMetaMap = new Map<string, { id: string; fsId: string; name: string; order: number }>();
  const machinesByStore = new Map<string, MachineConfig[]>();
  const ledgersByStore = new Map<string, Record<string, DailyRecord>>();
  const purchasesByStore = new Map<string, PurchaseRecord[]>();
  const subUnsubs = new Map<string, () => void>();

  let gotStores = false;

  const emitIfReady = () => {
    if (!gotStores || storeMetaMap.size === 0) return;

    const orderedMeta = Array.from(storeMetaMap.values()).sort((a, b) => {
      if (a.id === 'primary') return -1;
      if (b.id === 'primary') return 1;
      return a.order - b.order || a.id.localeCompare(b.id);
    });

    // Wait until all known stores have received their initial machines, ledgers, and purchases snapshots
    for (const meta of orderedMeta) {
      if (
        !machinesByStore.has(meta.id) ||
        !ledgersByStore.has(meta.id) ||
        !purchasesByStore.has(meta.id)
      ) {
        return;
      }
    }

    // Aggregate & deduplicate shared warehouse purchases across primary + any legacy branch collections
    const sharedPurchaseMap = new Map<string, PurchaseRecord>();
    for (const meta of orderedMeta) {
      for (const p of purchasesByStore.get(meta.id) ?? []) {
        if (!sharedPurchaseMap.has(p.id)) {
          sharedPurchaseMap.set(p.id, p);
        }
      }
    }
    const sharedPurchases = Array.from(sharedPurchaseMap.values());

    const branches: StoreBranch[] = orderedMeta.map((meta) => ({
      id: meta.id,
      name: meta.name,
      machines: [...(machinesByStore.get(meta.id) ?? [])].sort((a, b) => a.id - b.id),
      purchases: sharedPurchases,
      dailyRecords: { ...(ledgersByStore.get(meta.id) ?? {}) },
    }));

    const preferredId = getPreferredStoreId();
    const active = branches.find((b) => b.id === preferredId) ?? branches[0];
    if (!active || active.machines.length === 0) return;

    onUpdate(
      normalizeAppState(
        {
          storeName: active.name,
          activeStoreId: active.id,
          stores: branches,
          machines: active.machines,
          purchases: sharedPurchases,
          dailyRecords: active.dailyRecords,
        },
        active.id
      )
    );
  };

  const attachBranchListeners = (fsStoreId: string, localStoreId: string) => {
    if (subUnsubs.has(fsStoreId)) return;

    const machinesPath = `stores/${fsStoreId}/machines`;
    const unsubMachines = onSnapshot(
      query(collection(db, 'stores', fsStoreId, 'machines'), where('ownerId', '==', uid)),
      (snap) => {
        const list = snap.docs.map((d) => {
          const data = d.data();
          return {
            id: Number(data.machineId),
            name: String(data.name || ''),
            active: Boolean(data.active),
            type: data.type,
            slots: Array.isArray(data.slots) ? data.slots : [],
          } as MachineConfig;
        });
        machinesByStore.set(localStoreId, list);
        emitIfReady();
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, machinesPath);
      }
    );

    const ledgersPath = `stores/${fsStoreId}/dailyLedgers`;
    const unsubLedgers = onSnapshot(
      query(collection(db, 'stores', fsStoreId, 'dailyLedgers'), where('ownerId', '==', uid)),
      (snap) => {
        const nextRecords: Record<string, DailyRecord> = {};
        for (const d of snap.docs) {
          const data = d.data();
          const revenues: Record<number, number> = {};
          if (data.machineRevenues && typeof data.machineRevenues === 'object') {
            for (const [k, v] of Object.entries(data.machineRevenues)) {
              revenues[Number(k)] = Number(v) || 0;
            }
          }
          nextRecords[d.id] = {
            date: String(data.date || d.id),
            machineRevenues: revenues,
            supplyLogs: Array.isArray(data.supplyLogs) ? data.supplyLogs : [],
            note: data.note ? String(data.note) : undefined,
          };
        }
        ledgersByStore.set(localStoreId, nextRecords);
        emitIfReady();
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, ledgersPath);
      }
    );

    const purchasesPath = `stores/${fsStoreId}/purchases`;
    const unsubPurchases = onSnapshot(
      query(collection(db, 'stores', fsStoreId, 'purchases'), where('ownerId', '==', uid)),
      (snap) => {
        const list: PurchaseRecord[] = snap.docs.map((d) => {
          const data = d.data();
          const createdAtTs = data.createdAt?.toDate ? data.createdAt.toDate().toISOString() : '';
          purchaseFsStoreMap.set(d.id, fsStoreId);
          return {
            id: d.id,
            date: String(data.date || ''),
            productName: String(data.productName || ''),
            quantity: Number(data.quantity || 0),
            unitPrice: Number(data.unitPrice || 0),
            supplyAmount:
              typeof data.supplyAmount === 'number' ? data.supplyAmount : undefined,
            vatAmount:
              typeof data.vatAmount === 'number' ? data.vatAmount : undefined,
            totalAmount: Number(data.totalAmount || 0),
            vatIncluded:
              typeof data.vatIncluded === 'boolean' ? data.vatIncluded : undefined,
            supplier: String(data.supplier || ''),
            source: data.source === 'invoice-scan' ? 'invoice-scan' : 'manual',
            memo: data.memo ? String(data.memo) : undefined,
            isLockerPool: data.isLockerPool === true ? true : undefined,
            isOpeningStock: data.isOpeningStock === true ? true : undefined,
            createdAt: createdAtTs,
          };
        });
        purchasesByStore.set(localStoreId, list);
        emitIfReady();
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, purchasesPath);
      }
    );

    subUnsubs.set(fsStoreId, () => {
      unsubMachines();
      unsubLedgers();
      unsubPurchases();
    });
  };

  const unsubStores = onSnapshot(
    query(collection(db, 'stores'), where('ownerId', '==', uid)),
    (snap) => {
      const seenFsIds = new Set<string>();
      storeMetaMap.clear();

      snap.docs.forEach((d, idx) => {
        const fsId = d.id;
        const localId = fromFirestoreStoreId(uid, fsId);
        const data = d.data();
        const createdMs = data.createdAt?.toMillis ? data.createdAt.toMillis() : idx;
        seenFsIds.add(fsId);
        storeMetaMap.set(fsId, {
          id: localId,
          fsId,
          name: String(data.storeName || '1호점'),
          order: createdMs,
        });
        attachBranchListeners(fsId, localId);
      });

      // Clean up removed stores
      for (const [fsId, unsub] of subUnsubs.entries()) {
        if (!seenFsIds.has(fsId)) {
          unsub();
          subUnsubs.delete(fsId);
          const localId = fromFirestoreStoreId(uid, fsId);
          machinesByStore.delete(localId);
          ledgersByStore.delete(localId);
          purchasesByStore.delete(localId);
        }
      }

      gotStores = true;
      emitIfReady();
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, 'stores');
    }
  );

  return () => {
    unsubStores();
    for (const unsub of subUnsubs.values()) {
      unsub();
    }
    subUnsubs.clear();
  };
}

export async function createStoreBranchInFirestore(
  uid: string,
  branch: StoreBranch
) {
  const fsStoreId = toFirestoreStoreId(uid, branch.id);
  const storePath = `stores/${fsStoreId}`;
  try {
    await setDoc(doc(db, 'stores', fsStoreId), {
      ownerId: uid,
      storeName: (branch.name || '새 매장').trim().slice(0, 80),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    const batch = writeBatch(db);
    for (const m of branch.machines) {
      batch.set(
        doc(db, 'stores', fsStoreId, 'machines', String(m.id)),
        sanitizeMachinePayload(uid, m)
      );
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, storePath);
  }
}

export async function deleteStoreBranchInFirestore(
  uid: string,
  localStoreId: string
) {
  if (!localStoreId || localStoreId === 'primary') return;
  const fsStoreId = toFirestoreStoreId(uid, localStoreId);
  const storePath = `stores/${fsStoreId}`;
  try {
    // Migrate any legacy branch purchases to shared primary store before deleting branch
    const legacyPurSnap = await getDocs(
      query(collection(db, 'stores', fsStoreId, 'purchases'), where('ownerId', '==', uid))
    );
    if (!legacyPurSnap.empty) {
      const migrateBatch = writeBatch(db);
      legacyPurSnap.forEach((d) => {
        const data = d.data();
        const resolved = resolvePurchaseAmounts({
          quantity: Number(data.quantity || 0),
          unitPrice: Number(data.unitPrice || 0),
          totalAmount: Number(data.totalAmount || 0),
          supplyAmount: typeof data.supplyAmount === 'number' ? data.supplyAmount : undefined,
          vatAmount: typeof data.vatAmount === 'number' ? data.vatAmount : undefined,
          vatIncluded: typeof data.vatIncluded === 'boolean' ? data.vatIncluded : undefined,
        });
        purchaseFsStoreMap.set(d.id, uid);
        migrateBatch.set(doc(db, 'stores', uid, 'purchases', d.id), {
          ownerId: uid,
          date: String(data.date || ''),
          productName: String(data.productName || '').slice(0, 100),
          quantity: Math.max(1, resolved.quantity || 1),
          unitPrice: Math.max(0, resolved.unitPrice),
          supplyAmount: Math.max(0, resolved.supplyAmount),
          vatAmount: Math.max(0, resolved.vatAmount),
          totalAmount: Math.max(0, resolved.totalAmount),
          vatIncluded: Boolean(resolved.vatIncluded),
          supplier: String(data.supplier || '').slice(0, 100),
          source: data.source === 'invoice-scan' ? 'invoice-scan' : 'manual',
          memo: String(data.memo || '').slice(0, 200),
          createdAt: serverTimestamp(),
        });
      });
      await migrateBatch.commit();
    }

    await clearStoreSubcollections(uid, fsStoreId, true);
    await deleteDoc(doc(db, 'stores', fsStoreId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, storePath);
  }
}

export async function syncStoreName(
  uid: string,
  storeName: string,
  localStoreId = 'primary'
) {
  const fsStoreId = toFirestoreStoreId(uid, localStoreId);
  const path = `stores/${fsStoreId}`;
  try {
    await updateDoc(doc(db, 'stores', fsStoreId), {
      storeName: storeName.trim().slice(0, 80) || '1호점',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function syncMachineDoc(
  uid: string,
  machine: MachineConfig,
  localStoreId = 'primary'
) {
  const fsStoreId = toFirestoreStoreId(uid, localStoreId);
  const path = `stores/${fsStoreId}/machines/${machine.id}`;
  try {
    await setDoc(
      doc(db, 'stores', fsStoreId, 'machines', String(machine.id)),
      sanitizeMachinePayload(uid, machine)
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

/**
 * Slot-isolated transactional save: reads the latest remote machine document and
 * merges ONLY the explicitly changed slotIndex entries so untouched sibling slots
 * (e.g., slots 2~4 when editing slot 1) can never be overwritten with stale/blank values.
 */
export async function syncMachineSlotsDoc(
  uid: string,
  machine: MachineConfig,
  changedSlotIndices: number[],
  localStoreId = 'primary'
) {
  const cleanIndices = Array.from(
    new Set(changedSlotIndices.map((idx) => Math.round(Number(idx))).filter((idx) => idx >= 1 && idx <= 40))
  );
  if (cleanIndices.length === 0) return;
  const targetSet = new Set(cleanIndices);
  const fsStoreId = toFirestoreStoreId(uid, localStoreId);
  const path = `stores/${fsStoreId}/machines/${machine.id}`;
  const docRef = doc(db, 'stores', fsStoreId, 'machines', String(machine.id));

  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(docRef);
      const localPayload = sanitizeMachinePayload(uid, machine);
      if (!snap.exists()) {
        tx.set(docRef, localPayload);
        return;
      }

      const remoteData = snap.data();
      const remoteSlots = Array.isArray(remoteData.slots) ? remoteData.slots : [];
      const mergedByIndex = new Map<number, ReturnType<typeof sanitizeSlot>>();

      // 1. Preserve every remote slot verbatim first
      for (const rs of remoteSlots) {
        if (!rs || typeof rs !== 'object') continue;
        const idx = Math.round(Number((rs as { slotIndex?: unknown }).slotIndex) || 0);
        if (idx >= 1 && idx <= 40) {
          mergedByIndex.set(idx, sanitizeSlot(rs as MachineConfig['slots'][number]));
        }
      }

      // 2. Patch ONLY explicitly modified slot indices from local payload
      for (const ls of localPayload.slots) {
        if (targetSet.has(ls.slotIndex)) {
          mergedByIndex.set(ls.slotIndex, ls);
        } else if (!mergedByIndex.has(ls.slotIndex)) {
          // Only seed a missing sibling slot if local has meaningful data
          if (
            ls.productName.trim() !== '' ||
            ls.quantity > 0 ||
            (Array.isArray(ls.productHistory) && ls.productHistory.length > 0)
          ) {
            mergedByIndex.set(ls.slotIndex, ls);
          }
        }
      }

      const nextSlots = Array.from(mergedByIndex.values())
        .sort((a, b) => a.slotIndex - b.slotIndex)
        .slice(0, 40);

      tx.update(docRef, {
        name: localPayload.name,
        active: localPayload.active,
        type: localPayload.type,
        slots: nextSlots,
        updatedAt: serverTimestamp(),
      });
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function syncMachinesBatch(
  uid: string,
  machines: MachineConfig[],
  localStoreId = 'primary'
) {
  if (machines.length === 0) return;
  const fsStoreId = toFirestoreStoreId(uid, localStoreId);
  const path = `stores/${fsStoreId}/machines`;
  try {
    for (let i = 0; i < machines.length; i += 400) {
      const chunk = machines.slice(i, i + 400);
      const batch = writeBatch(db);
      for (const machine of chunk) {
        batch.set(
          doc(db, 'stores', fsStoreId, 'machines', String(machine.id)),
          sanitizeMachinePayload(uid, machine)
        );
      }
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteMachineDoc(
  uid: string,
  machineId: number,
  localStoreId = 'primary'
) {
  const fsStoreId = toFirestoreStoreId(uid, localStoreId);
  const path = `stores/${fsStoreId}/machines/${machineId}`;
  try {
    await deleteDoc(doc(db, 'stores', fsStoreId, 'machines', String(machineId)));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function syncPurchasesBatch(
  uid: string,
  purchases: PurchaseRecord[]
) {
  if (purchases.length === 0) return;
  const fsStoreId = uid; // Canonical shared warehouse stored under primary store
  const path = `stores/${fsStoreId}/purchases`;
  try {
    const batch = writeBatch(db);
    for (const p of purchases) {
      purchaseFsStoreMap.set(p.id, fsStoreId);
      batch.set(
        doc(db, 'stores', fsStoreId, 'purchases', p.id),
        sanitizePurchasePayload(uid, p)
      );
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deletePurchaseDoc(
  uid: string,
  purchaseId: string
) {
  const fsStoreId = purchaseFsStoreMap.get(purchaseId) ?? uid;
  const path = `stores/${fsStoreId}/purchases/${purchaseId}`;
  try {
    await deleteDoc(doc(db, 'stores', fsStoreId, 'purchases', purchaseId));
    purchaseFsStoreMap.delete(purchaseId);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function updatePurchasesBatch(
  uid: string,
  purchases: PurchaseRecord[]
) {
  if (purchases.length === 0) return;
  const byFsStore = new Map<string, PurchaseRecord[]>();
  for (const p of purchases) {
    const targetFsId = purchaseFsStoreMap.get(p.id) ?? uid;
    const list = byFsStore.get(targetFsId) ?? [];
    list.push(p);
    byFsStore.set(targetFsId, list);
  }

  for (const [fsStoreId, list] of byFsStore.entries()) {
    const path = `stores/${fsStoreId}/purchases`;
    try {
      const batch = writeBatch(db);
      for (const p of list) {
        const resolved = resolvePurchaseAmounts(p);
        batch.update(doc(db, 'stores', fsStoreId, 'purchases', p.id), {
          date: p.date,
          productName: p.productName.trim().slice(0, 100),
          quantity: Math.max(1, resolved.quantity || 1),
          unitPrice: Math.max(0, resolved.unitPrice),
          supplyAmount: Math.max(0, resolved.supplyAmount),
          vatAmount: Math.max(0, resolved.vatAmount),
          totalAmount: Math.max(0, resolved.totalAmount),
          vatIncluded: Boolean(resolved.vatIncluded),
          supplier: (p.supplier || '').trim().slice(0, 100),
          memo: (p.memo || '').trim().slice(0, 200),
          isLockerPool: Boolean(p.isLockerPool),
          isOpeningStock: Boolean(p.isOpeningStock),
        });
      }
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  }
}

export async function deletePurchasesBatch(
  uid: string,
  purchaseIds: string[]
) {
  if (purchaseIds.length === 0) return;
  const byFsStore = new Map<string, string[]>();
  for (const id of purchaseIds) {
    const targetFsId = purchaseFsStoreMap.get(id) ?? uid;
    const list = byFsStore.get(targetFsId) ?? [];
    list.push(id);
    byFsStore.set(targetFsId, list);
  }

  for (const [fsStoreId, ids] of byFsStore.entries()) {
    const path = `stores/${fsStoreId}/purchases`;
    try {
      const batch = writeBatch(db);
      for (const id of ids) {
        batch.delete(doc(db, 'stores', fsStoreId, 'purchases', id));
        purchaseFsStoreMap.delete(id);
      }
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }
  }
}

export async function syncDailyLedgerDoc(
  uid: string,
  record: DailyRecord,
  localStoreId = 'primary'
) {
  const fsStoreId = toFirestoreStoreId(uid, localStoreId);
  const path = `stores/${fsStoreId}/dailyLedgers/${record.date}`;
  try {
    await setDoc(
      doc(db, 'stores', fsStoreId, 'dailyLedgers', record.date),
      sanitizeDailyLedgerPayload(uid, record)
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}
