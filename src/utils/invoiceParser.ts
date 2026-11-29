import type { ScannedInvoiceItem } from '../types.ts';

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
  '청구금액',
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
  '에누리',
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

  // Match summary/payment labels with trailing annotations (e.g. "부가세(10%)", "카드(일시불)", "합계 금액")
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
  ];
  for (const prefix of prefixExcluded) {
    if (compact.startsWith(prefix)) {
      return true;
    }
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

export interface ParsedInvoicePayload {
  supplier: string;
  date: string;
  items: ScannedInvoiceItem[];
}

export function parseInvoicePayload(
  rawText: string,
  defaultDate = ''
): ParsedInvoicePayload {
  if (typeof rawText !== 'string' || !rawText.trim()) {
    throw new Error('AI 응답 수신 단계 오류: 모델에서 비어 있는 응답을 반환했습니다.');
  }

  const cleaned = stripMarkdownFences(rawText);
  let parsedData: unknown = null;

  // 1. Try direct JSON.parse first (prevents '[' inside supplier/product strings from breaking slice)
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
  let rows: unknown[] | null = null;

  if (Array.isArray(parsedData)) {
    rows = parsedData;
  } else if (parsedData && typeof parsedData === 'object') {
    const obj = parsedData as Record<string, unknown>;
    supplier = sanitizeSupplierName(
      obj.supplier ?? obj.vendor ?? obj.company ?? obj.storeName ?? obj.거래처 ?? obj.상호
    );
    rawDate = obj.date ?? obj.issueDate ?? obj.transactionDate ?? obj.작성일자 ?? obj.거래일자;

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

  const sanitized: ScannedInvoiceItem[] = [];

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
    let unitPrice: number | null =
      parsedUnit !== null && parsedUnit > 0 ? Math.round(parsedUnit) : null;

    const parsedTotal = normalizeNumericField(
      record.totalPrice ??
        record.totalAmount ??
        record.amount ??
        record.금액 ??
        record.공급가액 ??
        record.합계금액
    );
    let totalPrice: number | null =
      parsedTotal !== null && parsedTotal > 0 ? Math.round(parsedTotal) : null;

    if (unitPrice === null && totalPrice !== null && quantity > 0) {
      unitPrice = Math.round(totalPrice / quantity);
    } else if (totalPrice === null && unitPrice !== null && quantity > 0) {
      totalPrice = Math.round(quantity * unitPrice);
    }

    sanitized.push({
      productName,
      quantity,
      unitPrice,
      totalPrice,
    });
  }

  return {
    supplier,
    date: sanitizeIsoDate(rawDate, defaultDate),
    items: sanitized,
  };
}

export function parseInvoiceAiResponse(rawText: string): ScannedInvoiceItem[] {
  return parseInvoicePayload(rawText).items;
}
