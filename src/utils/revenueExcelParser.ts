import * as XLSX from 'xlsx';
import type { MachineConfig } from '../types';
import { formatMachineLabel } from './calculations';

export interface ParsedMachineRevenueMatch {
  machineId: number;
  machineLabel: string;
  terminalName: string;
  amount: number;
  previousAmount: number;
  active: boolean;
}

export interface ParsedRevenueExcelResult {
  fileName: string;
  sheetName: string;
  excelDateDisplay: string;
  excelDates: string[];
  dateMismatch: boolean;
  excelStoreDisplay: string;
  storeMismatch: boolean;
  matchedEntries: ParsedMachineRevenueMatch[];
  matchedTotalRevenue: number;
  ignoredCount: number;
  ignoredTotalRevenue: number;
}

function cleanCellText(val: unknown): string {
  if (val === null || val === undefined) return '';
  return String(val).replace(/\u00A0/g, ' ').trim();
}

function noSpaceLower(val: string): string {
  return val.replace(/\s+/g, '').toLowerCase();
}

function parseAmountValue(numVal: number | null, textVal: string): number {
  if (numVal !== null && Number.isFinite(numVal)) {
    return Math.max(0, Math.round(numVal));
  }
  const cleaned = textVal
    .replace(/,/g, '')
    .replace(/[₩원\s]/g, '')
    .replace(/[^\d.-]/g, '');
  if (!cleaned || cleaned === '-' || cleaned === '.') return 0;
  const parsed = Number(cleaned);
  if (!Number.isFinite(parsed)) return 0;
  return Math.max(0, Math.round(parsed));
}

function extractIsoDates(text: string): string[] {
  const matches = text.matchAll(/(\d{4})[.\-/](\d{1,2})[.\-/](\d{1,2})/g);
  const unique: string[] = [];
  for (const m of matches) {
    const yyyy = m[1];
    const mm = m[2].padStart(2, '0');
    const dd = m[3].padStart(2, '0');
    const iso = `${yyyy}-${mm}-${dd}`;
    if (!unique.includes(iso)) {
      unique.push(iso);
    }
  }
  return unique;
}

function normalizeStoreCompareKey(raw: string): string {
  return raw
    .replace(/\([^)]*\)/g, '')
    .replace(/\[[^\]]*\]/g, '')
    .replace(/\s+/g, '')
    .trim()
    .toLowerCase();
}

function doesStoreNameMatch(excelStore: string, currentStore: string): boolean {
  const a = normalizeStoreCompareKey(excelStore);
  const b = normalizeStoreCompareKey(currentStore);
  if (!a || !b) return true;
  if (a === b) return true;
  const stripBranchSuffix = (s: string) => (s.length > 1 && s.endsWith('점') ? s.slice(0, -1) : s);
  return stripBranchSuffix(a) === stripBranchSuffix(b);
}

function isSummaryRowText(text: string): boolean {
  const compact = noSpaceLower(text);
  if (!compact) return true;
  if (
    compact === '합계' ||
    compact === '총계' ||
    compact === '소계' ||
    compact === '총합계' ||
    compact === '전체합계'
  ) {
    return true;
  }
  if ((compact.startsWith('합계') || compact.startsWith('총계')) && !/^\d+/.test(compact)) {
    return true;
  }
  return false;
}

function isTerminalHeaderCell(text: string): boolean {
  const compact = noSpaceLower(text);
  return (
    compact === '단말기명' ||
    compact === '단말기' ||
    compact === '기계명' ||
    compact === '기계번호' ||
    compact === '터미널명' ||
    compact.includes('단말기명')
  );
}

function findAdjacentMetaValue(
  row: string[],
  colIdx: number,
  selfText: string,
  stopKeywords: string[]
): string {
  // Check inline "라벨 : 값" or "라벨: 값"
  const colonIdx = selfText.search(/[:：]/);
  if (colonIdx !== -1) {
    const afterColon = selfText.slice(colonIdx + 1).trim();
    if (afterColon) return afterColon;
  }

  for (let c = colIdx + 1; c < Math.min(row.length, colIdx + 8); c++) {
    const candidate = cleanCellText(row[c]);
    if (!candidate) continue;
    // Skip duplicate values propagated from a horizontally merged label cell
    if (candidate === selfText) continue;
    const compact = noSpaceLower(candidate);
    if (stopKeywords.some((kw) => compact.includes(kw))) break;
    return candidate;
  }
  return '';
}

function buildExpandedSheetGrid(sheet: XLSX.WorkSheet): {
  textGrid: string[][];
  numGrid: (number | null)[][];
  hasMerges: boolean;
} {
  const ref = sheet['!ref'];
  if (!ref) {
    return { textGrid: [], numGrid: [], hasMerges: false };
  }
  const range = XLSX.utils.decode_range(ref);
  const rowCount = range.e.r + 1;
  const colCount = range.e.c + 1;

  const textGrid: string[][] = Array.from({ length: rowCount }, () =>
    Array.from({ length: colCount }, () => '')
  );
  const numGrid: (number | null)[][] = Array.from({ length: rowCount }, () =>
    Array.from({ length: colCount }, () => null)
  );

  for (let r = range.s.r; r <= range.e.r; r++) {
    for (let c = range.s.c; c <= range.e.c; c++) {
      const addr = XLSX.utils.encode_cell({ r, c });
      const cell = sheet[addr] as XLSX.CellObject | undefined;
      if (!cell) continue;
      const formatted = cleanCellText(XLSX.utils.format_cell(cell));
      const rawText = formatted || cleanCellText(cell.v);
      textGrid[r][c] = rawText;
      if (cell.t === 'n' && typeof cell.v === 'number' && Number.isFinite(cell.v)) {
        numGrid[r][c] = cell.v;
      }
    }
  }

  const merges = sheet['!merges'] ?? [];
  for (const merge of merges) {
    const sr = Math.max(0, merge.s.r);
    const sc = Math.max(0, merge.s.c);
    const er = Math.min(rowCount - 1, merge.e.r);
    const ec = Math.min(colCount - 1, merge.e.c);
    const anchorText = textGrid[sr]?.[sc] ?? '';
    const anchorNum = numGrid[sr]?.[sc] ?? null;

    for (let r = sr; r <= er; r++) {
      for (let c = sc; c <= ec; c++) {
        if (!textGrid[r][c]) {
          textGrid[r][c] = anchorText;
        }
        if (numGrid[r][c] === null && anchorNum !== null) {
          numGrid[r][c] = anchorNum;
        }
      }
    }
  }

  return { textGrid, numGrid, hasMerges: merges.length > 0 };
}

function resolveAmountColumn(
  textGrid: string[][],
  topHeaderRow: number,
  subHeaderRow: number | null,
  terminalCol: number,
  hasMerges: boolean
): number {
  const colCount = Math.max(
    textGrid[topHeaderRow]?.length ?? 0,
    subHeaderRow !== null ? (textGrid[subHeaderRow]?.length ?? 0) : 0
  );

  // Build top-header labels; if merges weren't present (e.g. CSV), forward-fill parent header over sub-headers
  const topHeaders: string[] = [];
  let lastParentHeader = '';
  for (let c = 0; c < colCount; c++) {
    const rawTop = cleanCellText(textGrid[topHeaderRow]?.[c]);
    if (rawTop) {
      lastParentHeader = rawTop;
      topHeaders[c] = rawTop;
    } else if (!hasMerges && subHeaderRow !== null && cleanCellText(textGrid[subHeaderRow]?.[c])) {
      topHeaders[c] = lastParentHeader;
    } else {
      topHeaders[c] = '';
    }
  }

  if (subHeaderRow !== null) {
    // Priority 1: Top header is "총 매출" (or "합계 매출") and sub header is "금액"
    for (let c = 0; c < colCount; c++) {
      if (c === terminalCol) continue;
      const top = noSpaceLower(topHeaders[c]);
      const sub = noSpaceLower(cleanCellText(textGrid[subHeaderRow]?.[c]));
      if (
        (top.includes('총매출') || top.includes('합계매출') || top === '매출합계') &&
        (sub === '금액' || sub === '매출액' || sub === '매출금액')
      ) {
        return c;
      }
    }
    // Priority 2: Top header contains "총매출" and sub header includes "금액"
    for (let c = 0; c < colCount; c++) {
      if (c === terminalCol) continue;
      const top = noSpaceLower(topHeaders[c]);
      const sub = noSpaceLower(cleanCellText(textGrid[subHeaderRow]?.[c]));
      if (top.includes('총매출') && sub.includes('금액')) {
        return c;
      }
    }
  }

  // Priority 3: Single header cell mentioning 총매출금액 / 총매출
  const checkRows = subHeaderRow !== null ? [subHeaderRow, topHeaderRow] : [topHeaderRow];
  for (const r of checkRows) {
    for (let c = 0; c < colCount; c++) {
      if (c === terminalCol) continue;
      const cell = noSpaceLower(cleanCellText(textGrid[r]?.[c]));
      if (cell === '총매출금액' || cell === '총매출액' || cell === '총매출') {
        return c;
      }
    }
  }

  // Priority 4: Fallback to 매출금액 / 매출액 / 금액
  for (const r of checkRows) {
    for (let c = 0; c < colCount; c++) {
      if (c === terminalCol) continue;
      const cell = noSpaceLower(cleanCellText(textGrid[r]?.[c]));
      if (cell === '매출금액' || cell === '매출액' || cell === '금액') {
        return c;
      }
    }
  }

  return -1;
}

export async function parseTerminalRevenueExcel(
  file: File,
  options: {
    targetDateStr: string;
    currentStoreName: string;
    machines: MachineConfig[];
    existingRevenues: Record<number, number>;
  }
): Promise<ParsedRevenueExcelResult> {
  const buffer = await file.arrayBuffer();
  const isCsv = file.name.toLowerCase().endsWith('.csv');

  let workbook: XLSX.WorkBook;
  if (isCsv) {
    let csvText: string;
    try {
      csvText = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    } catch {
      csvText = new TextDecoder('euc-kr').decode(buffer);
    }
    workbook = XLSX.read(csvText, { type: 'string' });
  } else {
    workbook = XLSX.read(buffer, { type: 'array' });
  }

  const sheetName = workbook.SheetNames[0];
  if (!sheetName) {
    throw new Error('엑셀 파일에서 시트를 찾을 수 없습니다.');
  }
  const sheet = workbook.Sheets[sheetName];
  const { textGrid, numGrid, hasMerges } = buildExpandedSheetGrid(sheet);
  if (textGrid.length === 0) {
    throw new Error('엑셀 파일 내용이 비어 있습니다.');
  }

  // 1. Locate header row containing '단말기명'
  let topHeaderRow = -1;
  let terminalCol = -1;
  const maxHeaderScanRow = Math.min(textGrid.length - 1, 25);
  for (let r = 0; r <= maxHeaderScanRow; r++) {
    for (let c = 0; c < textGrid[r].length; c++) {
      if (isTerminalHeaderCell(textGrid[r][c])) {
        topHeaderRow = r;
        terminalCol = c;
        break;
      }
    }
    if (topHeaderRow !== -1) break;
  }

  if (topHeaderRow === -1 || terminalCol === -1) {
    throw new Error("엑셀에서 '단말기명' 컬럼 헤더를 찾을 수 없습니다.");
  }

  // Detect 2-tier merged header (e.g. rows 4~5)
  let subHeaderRow: number | null = null;
  if (topHeaderRow + 1 < textGrid.length) {
    const nextRow = textGrid[topHeaderRow + 1];
    const hasSubHeaderKeyword = nextRow.some((cell) => {
      const compact = noSpaceLower(cell);
      return (
        compact === '금액' ||
        compact === '건수' ||
        compact === '매출액' ||
        compact === '매출금액' ||
        isTerminalHeaderCell(cell)
      );
    });
    if (hasSubHeaderKeyword) {
      subHeaderRow = topHeaderRow + 1;
    }
  }

  const amountCol = resolveAmountColumn(
    textGrid,
    topHeaderRow,
    subHeaderRow,
    terminalCol,
    hasMerges
  );
  if (amountCol === -1) {
    throw new Error("엑셀에서 '총 매출' 하위 '금액' 컬럼을 찾을 수 없습니다.");
  }

  const dataStartRow = (subHeaderRow ?? topHeaderRow) + 1;

  // 2. Extract top metadata (조회일자, 조회매장/그룹) from rows above header
  const metaStopKeywords = ['조회일자', '조회기간', '조회매장', '조회그룹', '매장명', '그룹명'];
  let excelDateDisplay = '';
  let excelStoreDisplay = '';

  const metaLimit = Math.min(topHeaderRow, 8);
  for (let r = 0; r < metaLimit; r++) {
    for (let c = 0; c < textGrid[r].length; c++) {
      const cell = textGrid[r][c];
      if (!cell) continue;
      const compact = noSpaceLower(cell);

      if (
        !excelDateDisplay &&
        (compact.includes('조회일자') ||
          compact.includes('조회기간') ||
          compact.includes('정산일자') ||
          compact.includes('매출일자') ||
          compact.includes('거래일자'))
      ) {
        const val = findAdjacentMetaValue(textGrid[r], c, cell, metaStopKeywords);
        if (val) excelDateDisplay = val;
      }

      if (
        !excelStoreDisplay &&
        (compact.includes('조회매장') ||
          compact.includes('조회그룹') ||
          compact.includes('매장명') ||
          compact.includes('그룹명') ||
          compact.includes('가맹점명') ||
          compact === '매장' ||
          compact === '그룹')
      ) {
        const val = findAdjacentMetaValue(textGrid[r], c, cell, metaStopKeywords);
        if (val) excelStoreDisplay = val;
      }
    }
  }

  // Fallback scan for date string in top rows if label wasn't matched
  if (!excelDateDisplay) {
    for (let r = 0; r < metaLimit; r++) {
      for (let c = 0; c < textGrid[r].length; c++) {
        const cell = textGrid[r][c];
        if (/\d{4}[.\-/]\d{1,2}[.\-/]\d{1,2}/.test(cell)) {
          excelDateDisplay = cell;
          break;
        }
      }
      if (excelDateDisplay) break;
    }
  }

  const excelDates = excelDateDisplay ? extractIsoDates(excelDateDisplay) : [];
  const dateMismatch =
    excelDates.length > 0 &&
    !(excelDates.length === 1 && excelDates[0] === options.targetDateStr);

  const storeMismatch =
    Boolean(excelStoreDisplay) &&
    !doesStoreNameMatch(excelStoreDisplay, options.currentStoreName);

  // 3. Parse machine rows & match registered machine IDs
  const machinesById = new Map<number, MachineConfig>();
  for (const m of options.machines) {
    machinesById.set(m.id, m);
  }

  const aggregatedByMachine = new Map<
    number,
    { machine: MachineConfig; terminalNames: string[]; amount: number }
  >();
  let ignoredCount = 0;
  let ignoredTotalRevenue = 0;

  for (let r = dataStartRow; r < textGrid.length; r++) {
    const row = textGrid[r];
    if (!row) continue;
    const terminalName = cleanCellText(row[terminalCol]);
    if (!terminalName) continue;
    if (isSummaryRowText(terminalName)) continue;
    if (isTerminalHeaderCell(terminalName)) continue;

    const idMatch = terminalName.match(/^(\d+)/);
    if (!idMatch) continue;

    const machineId = Number(idMatch[1]);
    if (!Number.isFinite(machineId) || machineId <= 0) continue;

    const amount = parseAmountValue(
      numGrid[r]?.[amountCol] ?? null,
      cleanCellText(row[amountCol])
    );

    const matchedMachine = machinesById.get(machineId);
    if (!matchedMachine) {
      ignoredCount += 1;
      ignoredTotalRevenue += amount;
      continue;
    }

    const prev = aggregatedByMachine.get(machineId);
    if (prev) {
      if (!prev.terminalNames.includes(terminalName)) {
        prev.terminalNames.push(terminalName);
      }
      prev.amount += amount;
    } else {
      aggregatedByMachine.set(machineId, {
        machine: matchedMachine,
        terminalNames: [terminalName],
        amount,
      });
    }
  }

  const matchedEntries: ParsedMachineRevenueMatch[] = Array.from(
    aggregatedByMachine.values()
  )
    .sort((a, b) => a.machine.id - b.machine.id)
    .map((entry) => ({
      machineId: entry.machine.id,
      machineLabel: formatMachineLabel(entry.machine),
      terminalName: entry.terminalNames.join(', '),
      amount: entry.amount,
      previousAmount: options.existingRevenues[entry.machine.id] ?? 0,
      active: entry.machine.active,
    }));

  if (matchedEntries.length === 0) {
    throw new Error(
      '현재 매장의 기계 번호와 일치하는 정산 내역을 찾지 못했습니다. 단말기명이 숫자로 시작하는지 확인해주세요.'
    );
  }

  const matchedTotalRevenue = matchedEntries.reduce((sum, item) => sum + item.amount, 0);

  return {
    fileName: file.name,
    sheetName,
    excelDateDisplay,
    excelDates,
    dateMismatch,
    excelStoreDisplay,
    storeMismatch,
    matchedEntries,
    matchedTotalRevenue,
    ignoredCount,
    ignoredTotalRevenue,
  };
}
