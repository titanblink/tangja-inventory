import type { AppState, MachineConfig, MachineType } from '../types.ts';
import { resizeMachineSlots } from '../utils/calculations.ts';

export function createDefaultMachines(count = 20): MachineConfig[] {
  return Array.from({ length: count }, (_, idx) => {
    const id = idx + 1;
    const type: MachineType = id === 15 ? 'locker' : id <= 8 ? 'single' : 'quad';
    return {
      id,
      name: `${id}번`,
      active: id <= 12,
      type,
      slots: resizeMachineSlots([], type),
    };
  });
}

export function createEmptyState(): AppState {
  const machines = createDefaultMachines(20);
  const storeName = '1호점';

  return {
    storeName,
    activeStoreId: 'primary',
    stores: [
      {
        id: 'primary',
        name: storeName,
        machines,
        purchases: [],
        dailyRecords: {},
      },
    ],
    machines,
    purchases: [],
    dailyRecords: {},
  };
}

export function createInitialSeedState(): AppState {
  const lockerPresets = [
    { name: '산리오 시나모롤 키링', qty: 4, price: 2800, par: 5 },
    { name: '산리오 쿠로미 키링', qty: 5, price: 2800, par: 5 },
    { name: '산리오 마이멜로디 키링', qty: 2, price: 2800, par: 5 },
    { name: '포켓몬 피카츄 피규어', qty: 4, price: 4200, par: 4 },
    { name: '포켓몬 팬텀 미니쿠션', qty: 3, price: 4500, par: 4 },
    { name: '춘식이 무드등', qty: 2, price: 6800, par: 3 },
    { name: '망그러진 곰 파우치', qty: 4, price: 3600, par: 4 },
    { name: '디즈니 스티치 키링', qty: 3, price: 3200, par: 4 },
    { name: '치이카와 하치와레 미니', qty: 5, price: 3400, par: 5 },
    { name: '치이카와 우사기 미니', qty: 2, price: 3400, par: 5 },
    { name: '짱구 액션가면 피규어', qty: 3, price: 5200, par: 3 },
    { name: '도라에몽 미니 텀블러', qty: 2, price: 5900, par: 3 },
  ];

  const machines: MachineConfig[] = Array.from({ length: 20 }, (_, idx) => {
    const id = idx + 1;
    let type: MachineType = 'single';
    let name = `${id}번`;
    let active = true;

    if (id >= 1 && id <= 6) {
      type = 'single';
      name = `${id}번`;
    } else if (id >= 7 && id <= 14) {
      type = 'quad';
      name = `${id}번`;
    } else if (id === 15) {
      type = 'locker';
      name = '15번';
    } else if (id === 16) {
      type = 'quad';
      name = '16번';
    } else {
      type = 'single';
      name = `${id}번`;
      active = false;
    }

    const slots = resizeMachineSlots([], type);

    if (id === 1) {
      slots[0] = { slotIndex: 1, productName: '대형 시나모롤 봉제', quantity: 18, unitPrice: 7500, parLevel: 20 };
    } else if (id === 2) {
      slots[0] = { slotIndex: 1, productName: '대형 피카츄 인형', quantity: 22, unitPrice: 7200, parLevel: 20 };
    } else if (id === 3) {
      slots[0] = { slotIndex: 1, productName: '대형 쿠로미 봉제', quantity: 14, unitPrice: 7500, parLevel: 20 };
    } else if (id === 4) {
      slots[0] = { slotIndex: 1, productName: '춘식이 바디필로우', quantity: 11, unitPrice: 8900, parLevel: 15 };
    } else if (id === 5) {
      slots[0] = { slotIndex: 1, productName: '대형 망그러진 곰', quantity: 16, unitPrice: 7800, parLevel: 18 };
    } else if (id === 6) {
      slots[0] = { slotIndex: 1, productName: '치이카와 대형 쿠션', quantity: 19, unitPrice: 8200, parLevel: 18 };
    } else if (id === 7) {
      slots[0] = { slotIndex: 1, productName: '산리오 시나모롤 키링', quantity: 14, unitPrice: 2800, parLevel: 12 };
      slots[1] = { slotIndex: 2, productName: '산리오 쿠로미 키링', quantity: 12, unitPrice: 2800, parLevel: 12 };
      slots[2] = { slotIndex: 3, productName: '산리오 마이멜로디 키링', quantity: 9, unitPrice: 2800, parLevel: 12 };
      slots[3] = { slotIndex: 4, productName: '디즈니 스티치 키링', quantity: 11, unitPrice: 3200, parLevel: 12 };
    } else if (id === 8) {
      slots[0] = { slotIndex: 1, productName: '치이카와 하치와레 미니', quantity: 15, unitPrice: 3400, parLevel: 12 };
      slots[1] = { slotIndex: 2, productName: '치이카와 우사기 미니', quantity: 7, unitPrice: 3400, parLevel: 12 };
      slots[2] = { slotIndex: 3, productName: '망그러진 곰 파우치', quantity: 13, unitPrice: 3600, parLevel: 12 };
      slots[3] = { slotIndex: 4, productName: '포켓몬 팬텀 미니쿠션', quantity: 10, unitPrice: 4500, parLevel: 10 };
    } else if (id === 9) {
      slots[0] = { slotIndex: 1, productName: '포켓몬 피카츄 피규어', quantity: 8, unitPrice: 4200, parLevel: 10 };
      slots[1] = { slotIndex: 2, productName: '짱구 액션가면 피규어', quantity: 9, unitPrice: 5200, parLevel: 10 };
      slots[2] = { slotIndex: 3, productName: '춘식이 무드등', quantity: 6, unitPrice: 6800, parLevel: 8 };
      slots[3] = { slotIndex: 4, productName: '도라에몽 미니 텀블러', quantity: 7, unitPrice: 5900, parLevel: 8 };
    } else if (id >= 10 && id <= 14) {
      slots[0] = { slotIndex: 1, productName: '산리오 시나모롤 키링', quantity: 11, unitPrice: 2800, parLevel: 10 };
      slots[1] = { slotIndex: 2, productName: '산리오 쿠로미 키링', quantity: 10, unitPrice: 2800, parLevel: 10 };
      slots[2] = { slotIndex: 3, productName: '망그러진 곰 파우치', quantity: 8, unitPrice: 3600, parLevel: 10 };
      slots[3] = { slotIndex: 4, productName: '디즈니 스티치 키링', quantity: 9, unitPrice: 3200, parLevel: 10 };
    } else if (id === 15) {
      for (let s = 0; s < lockerPresets.length; s++) {
        const p = lockerPresets[s];
        slots[s] = {
          slotIndex: s + 1,
          productName: p.name,
          quantity: p.qty,
          unitPrice: p.price,
          parLevel: p.par,
        };
      }
    } else if (id === 16) {
      slots[0] = { slotIndex: 1, productName: '춘식이 무드등', quantity: 5, unitPrice: 6800, parLevel: 8 };
      slots[1] = { slotIndex: 2, productName: '도라에몽 미니 텀블러', quantity: 8, unitPrice: 5900, parLevel: 8 };
      slots[2] = { slotIndex: 3, productName: '짱구 액션가면 피규어', quantity: 6, unitPrice: 5200, parLevel: 8 };
      slots[3] = { slotIndex: 4, productName: '포켓몬 피카츄 피규어', quantity: 9, unitPrice: 4200, parLevel: 8 };
    }

    return { id, name, active, type, slots };
  });

  const rawPurchases = [
    {
      id: 'pur-101',
      date: '2026-11-02',
      productName: '대형 시나모롤 봉제',
      quantity: 60,
      unitPrice: 7500,
      totalAmount: 450000,
      supplier: '해피토이 도매',
      source: 'manual' as const,
      createdAt: '2026-11-02T10:00:00Z',
    },
    {
      id: 'pur-102',
      date: '2026-11-02',
      productName: '대형 피카츄 인형',
      quantity: 50,
      unitPrice: 7200,
      totalAmount: 360000,
      supplier: '해피토이 도매',
      source: 'manual' as const,
      createdAt: '2026-11-02T10:05:00Z',
    },
    {
      id: 'pur-103',
      date: '2026-11-02',
      productName: '대형 쿠로미 봉제',
      quantity: 45,
      unitPrice: 7500,
      totalAmount: 337500,
      supplier: '해피토이 도매',
      source: 'manual' as const,
      createdAt: '2026-11-02T10:10:00Z',
    },
    {
      id: 'pur-104',
      date: '2026-11-05',
      productName: '산리오 시나모롤 키링',
      quantity: 120,
      unitPrice: 2800,
      totalAmount: 336000,
      supplier: '코코캐릭터 유통',
      source: 'invoice-scan' as const,
      createdAt: '2026-11-05T14:20:00Z',
    },
    {
      id: 'pur-105',
      date: '2026-11-05',
      productName: '산리오 쿠로미 키링',
      quantity: 120,
      unitPrice: 2800,
      totalAmount: 336000,
      supplier: '코코캐릭터 유통',
      source: 'invoice-scan' as const,
      createdAt: '2026-11-05T14:20:00Z',
    },
    {
      id: 'pur-106',
      date: '2026-11-05',
      productName: '산리오 마이멜로디 키링',
      quantity: 80,
      unitPrice: 2800,
      totalAmount: 224000,
      supplier: '코코캐릭터 유통',
      source: 'invoice-scan' as const,
      createdAt: '2026-11-05T14:20:00Z',
    },
    {
      id: 'pur-107',
      date: '2026-11-09',
      productName: '춘식이 바디필로우',
      quantity: 35,
      unitPrice: 8900,
      totalAmount: 311500,
      supplier: '플레이박스 코리아',
      source: 'manual' as const,
      createdAt: '2026-11-09T11:30:00Z',
    },
    {
      id: 'pur-108',
      date: '2026-11-09',
      productName: '치이카와 대형 쿠션',
      quantity: 40,
      unitPrice: 8200,
      totalAmount: 328000,
      supplier: '플레이박스 코리아',
      source: 'manual' as const,
      createdAt: '2026-11-09T11:35:00Z',
    },
    {
      id: 'pur-109',
      date: '2026-11-12',
      productName: '망그러진 곰 파우치',
      quantity: 80,
      unitPrice: 3600,
      totalAmount: 288000,
      supplier: '코코캐릭터 유통',
      source: 'invoice-scan' as const,
      createdAt: '2026-11-12T15:00:00Z',
    },
    {
      id: 'pur-110',
      date: '2026-11-12',
      productName: '디즈니 스티치 키링',
      quantity: 70,
      unitPrice: 3200,
      totalAmount: 224000,
      supplier: '코코캐릭터 유통',
      source: 'invoice-scan' as const,
      createdAt: '2026-11-12T15:00:00Z',
    },
    {
      id: 'pur-111',
      date: '2026-11-15',
      productName: '포켓몬 피카츄 피규어',
      quantity: 45,
      unitPrice: 4200,
      totalAmount: 189000,
      supplier: '플레이박스 코리아',
      source: 'manual' as const,
      createdAt: '2026-11-15T13:10:00Z',
    },
    {
      id: 'pur-112',
      date: '2026-11-15',
      productName: '춘식이 무드등',
      quantity: 30,
      unitPrice: 6800,
      totalAmount: 204000,
      supplier: '플레이박스 코리아',
      source: 'manual' as const,
      createdAt: '2026-11-15T13:15:00Z',
    },
    {
      id: 'pur-113',
      date: '2026-11-15',
      productName: '치이카와 하치와레 미니',
      quantity: 50,
      unitPrice: 3400,
      totalAmount: 170000,
      supplier: '코코캐릭터 유통',
      source: 'manual' as const,
      createdAt: '2026-11-15T13:20:00Z',
    },
    {
      id: 'pur-114',
      date: '2026-11-15',
      productName: '치이카와 우사기 미니',
      quantity: 50,
      unitPrice: 3400,
      totalAmount: 170000,
      supplier: '코코캐릭터 유통',
      source: 'manual' as const,
      createdAt: '2026-11-15T13:25:00Z',
    },
    {
      id: 'pur-115',
      date: '2026-11-17',
      productName: '대형 망그러진 곰',
      quantity: 40,
      unitPrice: 7800,
      totalAmount: 312000,
      supplier: '해피토이 도매',
      source: 'manual' as const,
      createdAt: '2026-11-17T11:00:00Z',
    },
    {
      id: 'pur-116',
      date: '2026-11-17',
      productName: '포켓몬 팬텀 미니쿠션',
      quantity: 36,
      unitPrice: 4500,
      totalAmount: 162000,
      supplier: '플레이박스 코리아',
      source: 'manual' as const,
      createdAt: '2026-11-17T11:10:00Z',
    },
    {
      id: 'pur-117',
      date: '2026-11-17',
      productName: '짱구 액션가면 피규어',
      quantity: 30,
      unitPrice: 5200,
      totalAmount: 156000,
      supplier: '플레이박스 코리아',
      source: 'manual' as const,
      createdAt: '2026-11-17T11:15:00Z',
    },
    {
      id: 'pur-118',
      date: '2026-11-17',
      productName: '도라에몽 미니 텀블러',
      quantity: 25,
      unitPrice: 5900,
      totalAmount: 147500,
      supplier: '해피토이 도매',
      source: 'manual' as const,
      createdAt: '2026-11-17T11:20:00Z',
    },
  ];

  const purchases = rawPurchases.map((p) => {
    const supplyAmount = Math.round(p.totalAmount / 1.1);
    const vatAmount = p.totalAmount - supplyAmount;
    return {
      ...p,
      supplyAmount,
      vatAmount,
      vatIncluded: true,
    };
  });

  const dailyRecords: AppState['dailyRecords'] = {
    '2026-11-03': {
      date: '2026-11-03',
      machineRevenues: {
        1: 68000, 2: 54000, 3: 49000, 4: 42000, 5: 38000, 6: 46000,
        7: 41000, 8: 36000, 9: 39000, 10: 28000, 11: 25000, 12: 24000,
        13: 29000, 14: 21000, 15: 92000, 16: 35000,
      },
      supplyLogs: [
        { id: 'sup-301', machineId: 1, slotIndex: 1, productName: '대형 시나모롤 봉제', quantity: 10, unitPrice: 7500, totalAmount: 75000 },
        { id: 'sup-302', machineId: 2, slotIndex: 1, productName: '대형 피카츄 인형', quantity: 8, unitPrice: 7200, totalAmount: 57600 },
        { id: 'sup-303', machineId: 3, slotIndex: 1, productName: '대형 쿠로미 봉제', quantity: 8, unitPrice: 7500, totalAmount: 60000 },
      ],
    },
    '2026-11-06': {
      date: '2026-11-06',
      machineRevenues: {
        1: 84000, 2: 71000, 3: 66000, 4: 58000, 5: 51000, 6: 62000,
        7: 55000, 8: 48000, 9: 44000, 10: 33000, 11: 31000, 12: 29000,
        13: 36000, 14: 26000, 15: 118000, 16: 43000,
      },
      supplyLogs: [
        { id: 'sup-601', machineId: 7, slotIndex: 1, productName: '산리오 시나모롤 키링', quantity: 20, unitPrice: 2800, totalAmount: 56000 },
        { id: 'sup-602', machineId: 7, slotIndex: 2, productName: '산리오 쿠로미 키링', quantity: 20, unitPrice: 2800, totalAmount: 56000 },
        { id: 'sup-603', machineId: 10, slotIndex: 1, productName: '산리오 시나모롤 키링', quantity: 15, unitPrice: 2800, totalAmount: 42000 },
        { id: 'sup-604', machineId: 15, slotIndex: 1, productName: '산리오 시나모롤 키링', quantity: 8, unitPrice: 2800, totalAmount: 22400 },
      ],
    },
    '2026-11-07': {
      date: '2026-11-07',
      machineRevenues: {
        1: 112000, 2: 96000, 3: 89000, 4: 74000, 5: 69000, 6: 88000,
        7: 72000, 8: 68000, 9: 59000, 10: 44000, 11: 41000, 12: 39000,
        13: 47000, 14: 34000, 15: 154000, 16: 58000,
      },
      supplyLogs: [
        { id: 'sup-701', machineId: 1, slotIndex: 1, productName: '대형 시나모롤 봉제', quantity: 12, unitPrice: 7500, totalAmount: 90000 },
        { id: 'sup-702', machineId: 2, slotIndex: 1, productName: '대형 피카츄 인형', quantity: 10, unitPrice: 7200, totalAmount: 72000 },
        { id: 'sup-703', machineId: 7, slotIndex: 3, productName: '산리오 마이멜로디 키링', quantity: 18, unitPrice: 2800, totalAmount: 50400 },
      ],
    },
    '2026-11-10': {
      date: '2026-11-10',
      machineRevenues: {
        1: 59000, 2: 52000, 3: 48000, 4: 61000, 5: 44000, 6: 64000,
        7: 42000, 8: 39000, 9: 37000, 10: 27000, 11: 24000, 12: 22000,
        13: 28000, 14: 21000, 15: 88000, 16: 31000,
      },
      supplyLogs: [
        { id: 'sup-1001', machineId: 4, slotIndex: 1, productName: '춘식이 바디필로우', quantity: 12, unitPrice: 8900, totalAmount: 106800 },
        { id: 'sup-1002', machineId: 6, slotIndex: 1, productName: '치이카와 대형 쿠션', quantity: 14, unitPrice: 8200, totalAmount: 114800 },
      ],
    },
    '2026-11-13': {
      date: '2026-11-13',
      machineRevenues: {
        1: 91000, 2: 78000, 3: 72000, 4: 63000, 5: 59000, 6: 76000,
        7: 61000, 8: 55000, 9: 49000, 10: 37000, 11: 33000, 12: 31000,
        13: 39000, 14: 29000, 15: 132000, 16: 46000,
      },
      supplyLogs: [
        { id: 'sup-1301', machineId: 8, slotIndex: 3, productName: '망그러진 곰 파우치', quantity: 18, unitPrice: 3600, totalAmount: 64800 },
        { id: 'sup-1302', machineId: 7, slotIndex: 4, productName: '디즈니 스티치 키링', quantity: 15, unitPrice: 3200, totalAmount: 48000 },
        { id: 'sup-1303', machineId: 11, slotIndex: 2, productName: '산리오 쿠로미 키링', quantity: 15, unitPrice: 2800, totalAmount: 42000 },
      ],
    },
    '2026-11-14': {
      date: '2026-11-14',
      machineRevenues: {
        1: 128000, 2: 109000, 3: 98000, 4: 87000, 5: 76000, 6: 102000,
        7: 84000, 8: 79000, 9: 68000, 10: 51000, 11: 47000, 12: 43000,
        13: 54000, 14: 41000, 15: 176000, 16: 65000,
      },
      supplyLogs: [
        { id: 'sup-1401', machineId: 1, slotIndex: 1, productName: '대형 시나모롤 봉제', quantity: 14, unitPrice: 7500, totalAmount: 105000 },
        { id: 'sup-1402', machineId: 3, slotIndex: 1, productName: '대형 쿠로미 봉제', quantity: 12, unitPrice: 7500, totalAmount: 90000 },
        { id: 'sup-1403', machineId: 15, slotIndex: 4, productName: '포켓몬 피카츄 피규어', quantity: 10, unitPrice: 4200, totalAmount: 42000 },
      ],
    },
    '2026-11-16': {
      date: '2026-11-16',
      machineRevenues: {
        1: 74000, 2: 65000, 3: 58000, 4: 54000, 5: 49000, 6: 68000,
        7: 51000, 8: 46000, 9: 43000, 10: 31000, 11: 28000, 12: 26000,
        13: 34000, 14: 25000, 15: 104000, 16: 39000,
      },
      supplyLogs: [
        { id: 'sup-1601', machineId: 8, slotIndex: 1, productName: '치이카와 하치와레 미니', quantity: 18, unitPrice: 3400, totalAmount: 61200 },
        { id: 'sup-1602', machineId: 8, slotIndex: 2, productName: '치이카와 우사기 미니', quantity: 16, unitPrice: 3400, totalAmount: 54400 },
        { id: 'sup-1603', machineId: 9, slotIndex: 3, productName: '춘식이 무드등', quantity: 8, unitPrice: 6800, totalAmount: 54400 },
      ],
    },
    '2026-11-18': {
      date: '2026-11-18',
      machineRevenues: {
        1: 86000, 2: 72000, 3: 64000, 4: 59000, 5: 53000, 6: 75000,
        7: 56000, 8: 51000, 9: 48000, 10: 35000, 11: 31000, 12: 28000,
        13: 37000, 14: 27000, 15: 121000, 16: 44000,
      },
      supplyLogs: [
        { id: 'sup-1801', machineId: 5, slotIndex: 1, productName: '대형 망그러진 곰', quantity: 10, unitPrice: 7800, totalAmount: 78000 },
        { id: 'sup-1802', machineId: 9, slotIndex: 2, productName: '짱구 액션가면 피규어', quantity: 10, unitPrice: 5200, totalAmount: 52000 },
        { id: 'sup-1803', machineId: 16, slotIndex: 2, productName: '도라에몽 미니 텀블러', quantity: 8, unitPrice: 5900, totalAmount: 47200 },
      ],
    },
  };

  return {
    storeName: '스타크레인 1호점',
    activeStoreId: 'primary',
    stores: [
      {
        id: 'primary',
        name: '스타크레인 1호점',
        machines,
        purchases,
        dailyRecords,
      },
    ],
    machines,
    purchases,
    dailyRecords,
  };
}
