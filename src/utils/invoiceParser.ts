import type { InvoiceTaxMode, ScannedInvoiceItem, ScannedInvoiceResult } from '../types.ts';

const EXACT_EXCLUDED_LABELS = new Set([
  '합계',
  '실물합계',
  '총합계',
  '총액',
  '합계금액',
  '공급가액',
  '공급가',
  '부가세',
  '부가가치세',
  '세액',
  'vat',
  '받을금액',
  '결제금액',
  '총결제금액',
  '총결제',
  '청구금액',
  '청구액',
  '면세물품가액',
  '과세물품가액',
  '카드',
  '신용카드',
  '체크카드',
  '카드결제',
  '현금',
  '현금결제',
  '현금영수증',
  '거스름돈',
  '잔돈',
  '소계',
  '총계',
  '누계',
  '전잔금',
  '미수금',
  '입금액',
  '할인',
  '할인금액',
  '할인액',
  '에누리',
  '무료배송',
  '배송비',
  '택배비',
  '운송비',
  '운임',
  '운임비',
  '포장비',
  '선불택배',
  '착불',
  '수수료',
]);

export function sanitizeIsoDate(rawDate: unknown, fallbackDate: string): string {
  if (typeof rawDate === 'string') {
    const trimmed = rawDate.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      return trimmed;
    }
    const normalizedMatch = trimmed.match(/(\d{4})[./년\-\s]+(\d{1,2})[./월\-\s]+(\d{1,2})/);
    if (normalizedMatch) {
      const y = normalizedMatch[1];
      const m = normalizedMatch[2].padStart(2, '0');
      const d = normalizedMatch[3].padStart(2, '0');
      const mNum = Number(m);
      const dNum = Number(d);
      if (mNum >= 1 && mNum <= 12 && dNum >= 1 && dNum <= 31) {
        return `${y}-${m}-${d}`;
      }
    }
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(fallbackDate)) {
    return fallbackDate;
  }
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function normalizeNumericField(value: unknown): number | null {
  if (value === null || value === undefined || value === '') {
    return null;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === 'string') {
    const stripped = value
      .replace(/[,\s원₩￦개입봉박스eaEA]/g, '')
      .trim();
    if (!stripped) return null;

    const direct = Number(stripped);
    if (Number.isFinite(direct)) {
      return direct;
    }

    const match = stripped.match(/-?\d+(?:\.\d+)?/);
    if (match) {
      const extracted = Number(match[0]);
      if (Number.isFinite(extracted)) {
        return extracted;
      }
    }
    return null;
  }
  return null;
}

export function isExcludedSummaryRow(productName: string): boolean {
  const normalized = productName.trim();
  if (!normalized) return true;

  const compact = normalized
    .replace(/[\s:：()[\]{}.,\-_/]/g, '')
    .toLowerCase();
  if (!compact) return true;

  if (EXACT_EXCLUDED_LABELS.has(compact)) {
    return true;
  }

  // Match summary/payment/delivery labels with annotations (e.g. "무료배송(조건부)", "배송비 별도", "부가세(10%)")
  const prefixExcluded = [
    '합계',
    '실물합계',
    '총합계',
    '소계',
    '공급가액',
    '부가세',
    '부가가치세',
    '받을금액',
    '거스름돈',
    '카드결제',
    '신용카드',
    '체크카드',
    '현금결제',
    '무료배송',
    '배송비',
    '택배비',
    '운송비',
    '운임',
    '포장비',
  ];
  for (const prefix of prefixExcluded) {
    if (compact.startsWith(prefix)) {
      return true;
    }
  }

  if (
    /(무료배송|배송비|택배비|운송비|운임비|선불택배|착불배송|포장비|결제수수료)/.test(
      compact
    )
  ) {
    return true;
  }

  if (/^카드(승인|금액|취소|매출)?$/.test(compact) || /^현금(승인|금액|지불)?$/.test(compact)) {
    return true;
  }

  return false;
}

function stripMarkdownFences(rawText: string): string {
  return rawText
    .replace(/```(?:json)?/gi, '')
    .replace(/```/g, '')
    .trim();
}

function sanitizeSupplierName(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const clean = raw.trim().replace(/\s+/g, ' ');
  if (!clean) return '';
  const lowered = clean.toLowerCase();
  if (
    lowered === 'null' ||
    lowered === 'undefined' ||
    clean === '없음' ||
    clean === '미상' ||
    clean === '거래처명 없음'
  ) {
    return '';
  }
  return clean;
}

function normalizeTaxMode(raw: unknown): InvoiceTaxMode {
  if (raw === 'vat-excluded' || raw === 'vat-included') {
    return raw;
  }
  return 'unknown';
}

export type ParsedInvoicePayload = ScannedInvoiceResult;

export function parseInvoicePayload(
  rawText: string,
  defaultDate = ''
): ParsedInvoicePayload {
  if (typeof rawText !== 'string' || !rawText.trim()) {
    throw new Error('AI 응답 수신 단계 오류: 모델에서 비어 있는 응답을 반환했습니다.');
  }

  const cleaned = stripMarkdownFences(rawText);
  let parsedData: unknown = null;

  // 1. Try direct JSON.parse first
  try {
    parsedData = JSON.parse(cleaned);
  } catch {
    // 2. Try slicing outermost JSON object { ... }
    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      try {
        parsedData = JSON.parse(cleaned.slice(firstBrace, lastBrace + 1));
      } catch {
        // Fall through to array slice
      }
    }

    // 3. Try slicing outermost JSON array [ ... ]
    if (parsedData === null) {
      const firstBracket = cleaned.indexOf('[');
      const lastBracket = cleaned.lastIndexOf(']');
      if (firstBracket !== -1 && lastBracket > firstBracket) {
        try {
          parsedData = JSON.parse(cleaned.slice(firstBracket, lastBracket + 1));
        } catch (err) {
          const detail = err instanceof Error ? err.message : '알 수 없는 JSON 형식 오류';
          throw new Error(
            `JSON 파싱 단계 오류: AI 응답에서 상품 목록 JSON을 해석하지 못했습니다. (${detail})`
          );
        }
      } else {
        throw new Error(
          'JSON 파싱 단계 오류: AI 응답에서 유효한 JSON 객체 또는 배열을 찾지 못했습니다.'
        );
      }
    }
  }

  let supplier = '';
  let rawDate: unknown = '';
  let statedTotalAmount: number | null = null;
  let statedSupplyTotal: number | null = null;
  let statedVatTotal: number | null = null;
  let rawTaxMode: InvoiceTaxMode = 'unknown';
  let rows: unknown[] | null = null;

  if (Array.isArray(parsedData)) {
    rows = parsedData;
  } else if (parsedData && typeof parsedData === 'object') {
    const obj = parsedData as Record<string, unknown>;
    supplier = sanitizeSupplierName(
      obj.supplier ?? obj.vendor ?? obj.company ?? obj.storeName ?? obj.거래처 ?? obj.상호
    );
    rawDate = obj.date ?? obj.issueDate ?? obj.transactionDate ?? obj.작성일자 ?? obj.거래일자;

    const totalNum = normalizeNumericField(
      obj.statedTotalAmount ?? obj.totalAmount ?? obj.grandTotal ?? obj.합계금액 ?? obj.총금액
    );
    statedTotalAmount = totalNum !== null && totalNum > 0 ? Math.round(totalNum) : null;

    const supplyNum = normalizeNumericField(
      obj.statedSupplyTotal ?? obj.supplyTotal ?? obj.공급가액합계
    );
    statedSupplyTotal = supplyNum !== null && supplyNum > 0 ? Math.round(supplyNum) : null;

    const vatNum = normalizeNumericField(obj.statedVatTotal ?? obj.vatTotal ?? obj.부가세합계);
    statedVatTotal = vatNum !== null && vatNum > 0 ? Math.round(vatNum) : null;

    rawTaxMode = normalizeTaxMode(obj.taxMode);

    if (Array.isArray(obj.items)) {
      rows = obj.items;
    } else if (Array.isArray(obj.products)) {
      rows = obj.products;
    } else if (Array.isArray(obj.rows)) {
      rows = obj.rows;
    } else if (Array.isArray(obj.data)) {
      rows = obj.data;
    } else if (Array.isArray(obj.list)) {
      rows = obj.list;
    }
  }

  if (!rows) {
    throw new Error(
      '응답 구조 검증 단계 오류: 추출 결과가 상품 목록 배열 형태가 아닙니다.'
    );
  }

  interface RawExtractedRow {
    productName: string;
    quantity: number;
    rawUnit: number | null;
    rawSupply: number | null;
    rawVat: number | null;
    rawTotal: number | null;
    priceIncludesVat?: boolean;
  }

  const rawRows: RawExtractedRow[] = [];

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (!row || typeof row !== 'object') continue;
    const record = row as Record<string, unknown>;

    const rawName =
      record.productName ??
      record.name ??
      record.itemName ??
      record.product ??
      record.item ??
      record.품명 ??
      record.상품명 ??
      record.제품명 ??
      '';
    const productName =
      typeof rawName === 'string'
        ? rawName.trim().replace(/\s+/g, ' ')
        : String(rawName ?? '').trim();

    if (!productName || isExcludedSummaryRow(productName)) {
      continue;
    }

    const parsedQty = normalizeNumericField(
      record.quantity ?? record.qty ?? record.count ?? record.수량
    );
    const quantity = parsedQty !== null ? Math.max(0, Math.round(parsedQty)) : 0;

    const parsedUnit = normalizeNumericField(
      record.unitPrice ?? record.price ?? record.단가
    );
    const rawUnit = parsedUnit !== null && parsedUnit > 0 ? Math.round(parsedUnit) : null;

    const parsedSupply = normalizeNumericField(
      record.supplyAmount ?? record.supplyPrice ?? record.공급가액 ?? record.공급가
    );
    const rawSupply =
      parsedSupply !== null && parsedSupply > 0 ? Math.round(parsedSupply) : null;

    const parsedVat = normalizeNumericField(
      record.vatAmount ?? record.vat ?? record.taxAmount ?? record.부가세 ?? record.세액
    );
    const rawVat = parsedVat !== null && parsedVat > 0 ? Math.round(parsedVat) : null;

    const parsedTotal = normalizeNumericField(
      record.totalPrice ??
        record.totalAmount ??
        record.amount ??
        record.금액 ??
        record.합계금액
    );
    const rawTotal = parsedTotal !== null && parsedTotal > 0 ? Math.round(parsedTotal) : null;

    const priceIncludesVat =
      typeof record.priceIncludesVat === 'boolean' ? record.priceIncludesVat : undefined;

    rawRows.push({
      productName,
      quantity,
      rawUnit,
      rawSupply,
      rawVat,
      rawTotal,
      priceIncludesVat,
    });
  }

  // Reconcile document-level tax mode without double-taxing
  const hasExplicitRowVat = rawRows.some(
    (r) => r.rawSupply !== null && r.rawSupply > 0 && r.rawVat !== null && r.rawVat > 0
  );
  const sumRawLines = rawRows.reduce((acc, r) => {
    const lineVal =
      r.rawSupply ??
      r.rawTotal ??
      (r.rawUnit !== null && r.quantity > 0 ? r.rawUnit * r.quantity : 0);
    return acc + (lineVal || 0);
  }, 0);

  let resolvedTaxMode: InvoiceTaxMode = rawTaxMode;
  if (hasExplicitRowVat) {
    resolvedTaxMode = 'vat-excluded';
  } else if (statedVatTotal !== null && statedVatTotal > 0 && sumRawLines > 0) {
    if (
      statedSupplyTotal !== null &&
      statedSupplyTotal > 0 &&
      Math.abs(sumRawLines - statedSupplyTotal) <= Math.max(150, statedSupplyTotal * 0.03)
    ) {
      resolvedTaxMode = 'vat-excluded';
    } else if (
      statedTotalAmount !== null &&
      statedTotalAmount > 0 &&
      Math.abs(sumRawLines * 1.1 - statedTotalAmount) <= Math.max(250, statedTotalAmount * 0.03)
    ) {
      resolvedTaxMode = 'vat-excluded';
    } else if (
      statedTotalAmount !== null &&
      statedTotalAmount > 0 &&
      Math.abs(sumRawLines - statedTotalAmount) <= Math.max(250, statedTotalAmount * 0.03)
    ) {
      resolvedTaxMode = 'vat-included';
    } else if (resolvedTaxMode === 'unknown') {
      resolvedTaxMode = 'vat-excluded';
    }
  } else if (statedTotalAmount !== null && statedTotalAmount > 0 && sumRawLines > 0) {
    if (Math.abs(sumRawLines * 1.1 - statedTotalAmount) <= Math.max(250, statedTotalAmount * 0.03)) {
      resolvedTaxMode = 'vat-excluded';
    } else if (
      Math.abs(sumRawLines - statedTotalAmount) <= Math.max(250, statedTotalAmount * 0.03)
    ) {
      resolvedTaxMode = 'vat-included';
    }
  }

  const sanitized: ScannedInvoiceItem[] = rawRows.map((r) => {
    let supplyAmount: number | null = null;
    let vatAmount: number | null = null;
    let totalPrice: number | null = null;
    let unitPrice: number | null = null;
    let rawUnitPrice: number | null = r.rawUnit;
    let rawTotalAmount: number | null = null;

    if (r.rawSupply !== null && r.rawVat !== null) {
      // Explicit separated supplyAmount & vatAmount on row
      supplyAmount = r.rawSupply;
      vatAmount = r.rawVat;
      totalPrice = supplyAmount + vatAmount;
      unitPrice =
        r.quantity > 0
          ? Math.round(totalPrice / r.quantity)
          : r.rawUnit !== null
            ? Math.round(r.rawUnit * 1.1)
            : null;
      rawUnitPrice =
        r.rawUnit !== null
          ? r.rawUnit
          : r.quantity > 0
            ? Math.round(supplyAmount / r.quantity)
            : null;
      rawTotalAmount = supplyAmount;
    } else if (
      r.priceIncludesVat === false ||
      (resolvedTaxMode === 'vat-excluded' && r.priceIncludesVat !== true)
    ) {
      // Check if rawTotal already equals rawSupply * 1.1
      if (
        r.rawSupply !== null &&
        r.rawTotal !== null &&
        Math.abs(r.rawTotal - Math.round(r.rawSupply * 1.1)) <= Math.max(20, r.rawSupply * 0.02)
      ) {
        supplyAmount = r.rawSupply;
        totalPrice = r.rawTotal;
        vatAmount = Math.max(0, totalPrice - supplyAmount);
        rawTotalAmount = supplyAmount;
      } else {
        const netLine =
          r.rawSupply ??
          r.rawTotal ??
          (r.rawUnit !== null && r.quantity > 0 ? r.quantity * r.rawUnit : null);
        if (netLine !== null) {
          supplyAmount = netLine;
          vatAmount = r.rawVat !== null ? r.rawVat : Math.round(supplyAmount * 0.1);
          totalPrice = supplyAmount + vatAmount;
          rawTotalAmount = supplyAmount;
        }
      }
      unitPrice =
        r.quantity > 0 && totalPrice !== null
          ? Math.round(totalPrice / r.quantity)
          : r.rawUnit !== null
            ? Math.round(r.rawUnit * 1.1)
            : null;
      rawUnitPrice =
        r.rawUnit !== null
          ? r.rawUnit
          : r.quantity > 0 && supplyAmount !== null
            ? Math.round(supplyAmount / r.quantity)
            : null;
    } else {
      // VAT-included or unknown (treat extracted total as VAT-inclusive without adding 10%)
      totalPrice =
        r.rawTotal ??
        (r.rawUnit !== null && r.quantity > 0 ? r.quantity * r.rawUnit : null) ??
        (r.rawSupply !== null ? r.rawSupply + (r.rawVat ?? 0) : null);
      if (totalPrice !== null) {
        supplyAmount = Math.round(totalPrice / 1.1);
        vatAmount = Math.max(0, totalPrice - supplyAmount);
      }
      unitPrice =
        r.quantity > 0 && totalPrice !== null
          ? Math.round(totalPrice / r.quantity)
          : r.rawUnit !== null
            ? r.rawUnit
            : null;
      rawUnitPrice = r.rawUnit !== null ? r.rawUnit : unitPrice;
      rawTotalAmount = totalPrice;
    }

    return {
      productName: r.productName,
      quantity: r.quantity,
      unitPrice,
      totalPrice,
      supplyAmount,
      vatAmount,
      priceIncludesVat:
        r.priceIncludesVat ?? (resolvedTaxMode === 'vat-included' ? true : false),
      rawUnitPrice,
      rawTotalAmount,
    };
  });

  return {
    supplier,
    date: sanitizeIsoDate(rawDate, defaultDate),
    statedTotalAmount,
    statedSupplyTotal,
    statedVatTotal,
    taxMode: resolvedTaxMode,
    items: sanitized,
  };
}

export function parseInvoiceAiResponse(rawText: string): ScannedInvoiceItem[] {
  return parseInvoicePayload(rawText).items;
}
