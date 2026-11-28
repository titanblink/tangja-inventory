import type { ScannedInvoiceItem } from '../types';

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

export function parseInvoiceAiResponse(rawText: string): ScannedInvoiceItem[] {
  if (typeof rawText !== 'string' || !rawText.trim()) {
    throw new Error('AI 응답 수신 단계 오류: 모델에서 비어 있는 응답을 반환했습니다.');
  }

  const cleaned = stripMarkdownFences(rawText);
  let parsedData: unknown = null;

  const firstBracket = cleaned.indexOf('[');
  const lastBracket = cleaned.lastIndexOf(']');

  if (firstBracket !== -1 && lastBracket > firstBracket) {
    const arraySlice = cleaned.slice(firstBracket, lastBracket + 1);
    try {
      parsedData = JSON.parse(arraySlice);
    } catch {
      // Fall back to full cleaned string below (e.g. object wrapper containing brackets)
    }
  }

  if (parsedData === null) {
    try {
      parsedData = JSON.parse(cleaned);
    } catch (err) {
      const detail = err instanceof Error ? err.message : '알 수 없는 JSON 형식 오류';
      throw new Error(
        `JSON 파싱 단계 오류: AI 응답에서 상품 배열([ ... ])을 해석하지 못했습니다. (${detail})`
      );
    }
  }

  let rows: unknown[] | null = null;
  if (Array.isArray(parsedData)) {
    rows = parsedData;
  } else if (parsedData && typeof parsedData === 'object') {
    const obj = parsedData as Record<string, unknown>;
    if (Array.isArray(obj.items)) {
      rows = obj.items;
    } else if (Array.isArray(obj.rows)) {
      rows = obj.rows;
    } else if (Array.isArray(obj.data)) {
      rows = obj.data;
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

    const rawName = record.productName ?? record.name ?? record.itemName ?? '';
    const productName =
      typeof rawName === 'string'
        ? rawName.trim().replace(/\s+/g, ' ')
        : String(rawName ?? '').trim();

    if (!productName || isExcludedSummaryRow(productName)) {
      continue;
    }

    const parsedQty = normalizeNumericField(record.quantity ?? record.qty ?? record.count);
    const quantity = parsedQty !== null ? Math.max(0, Math.round(parsedQty)) : 0;

    const parsedUnit = normalizeNumericField(record.unitPrice ?? record.price);
    let unitPrice: number | null =
      parsedUnit !== null ? Math.max(0, Math.round(parsedUnit)) : null;

    const parsedTotal = normalizeNumericField(
      record.totalPrice ?? record.totalAmount ?? record.amount
    );
    let totalPrice: number | null =
      parsedTotal !== null ? Math.max(0, Math.round(parsedTotal)) : null;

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

  return sanitized;
}
