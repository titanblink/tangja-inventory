import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type { ScannedInvoiceResult } from '../src/types.ts';
import { parseInvoicePayload, sanitizeIsoDate } from '../src/utils/invoiceParser.ts';

let cachedClient: GoogleGenAI | null = null;
let cachedApiKey = '';

function getServerGeminiClient(): GoogleGenAI {
  const apiKey = (process.env.GEMINI_API_KEY || process.env.VITE_GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY 환경변수가 설정되지 않았습니다. Vercel 프로젝트의 Environment Variables 또는 Settings > Secrets 패널에서 GEMINI_API_KEY를 설정해 주세요.'
    );
  }
  if (!cachedClient || cachedApiKey !== apiKey) {
    cachedClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
    cachedApiKey = apiKey;
  }
  return cachedClient;
}

export interface ScanInvoiceServerParams {
  imageBase64: string;
  mimeType?: string;
  defaultDate?: string;
}

export async function scanInvoiceOnServer({
  imageBase64,
  mimeType,
  defaultDate,
}: ScanInvoiceServerParams): Promise<ScannedInvoiceResult> {
  const trimmedImage = (imageBase64 || '').trim();
  if (!trimmedImage) {
    throw new Error('이미지 검증 단계 오류: 분석할 명세서 이미지 데이터가 비어 있습니다.');
  }

  const commaIdx = trimmedImage.indexOf(',');
  const cleanBase64 = commaIdx !== -1 ? trimmedImage.slice(commaIdx + 1).trim() : trimmedImage;
  if (!cleanBase64) {
    throw new Error('이미지 데이터 추출 단계 오류: 유효한 Base64 이미지 본문이 없습니다.');
  }

  let resolvedMime =
    typeof mimeType === 'string' && mimeType.trim() ? mimeType.trim() : 'image/jpeg';
  if (trimmedImage.startsWith('data:')) {
    const semiIdx = trimmedImage.indexOf(';');
    if (semiIdx > 5 && (commaIdx === -1 || semiIdx < commaIdx)) {
      const extractedMime = trimmedImage.slice(5, semiIdx).trim();
      if (extractedMime) resolvedMime = extractedMime;
    }
  }

  const ai = getServerGeminiClient();

  const imagePart = {
    inlineData: {
      mimeType: resolvedMime,
      data: cleanBase64,
    },
  };

  const promptText = `한국 거래명세서/영수증 이미지에서 아래 JSON 객체만 추출해.

필드:
- supplier: 상단 '공급자(판매처)' 칸의 상호명·거래처명 (예: 제이월드, 해피토이. '공급받는자' 제외, 없으면 "")
- date: 발행일·거래일자 YYYY-MM-DD (없으면 "")
- items: 표 첫 줄부터 마지막 줄까지 누락 없이 모든 품목 행 배열
  - productName: 제품명 (규격/입수 포함 가능, 합계/부가세/결제 행 제외)
  - quantity: 수량 (숫자, 없으면 0)
  - unitPrice: 단가 (숫자, 없으면 0)
  - totalPrice: 총금액 (숫자, 없으면 0)

규칙:
- 1~2개만 뽑고 멈추지 말고 표의 모든 상품 행을 전부 추출해.
- 열 순서가 달라도 문맥과 숫자로 제품명·수량·단가·총금액을 정확히 구분해.
- 합계·실물합계·공급가액·부가세·받을금액·카드·현금·거스름돈·소계 행은 제외해.
- 마크다운 코드블록이나 설명 없이 순수 JSON만 출력해.`;

  const invoiceSchema = {
    type: Type.OBJECT,
    properties: {
      supplier: {
        type: Type.STRING,
        description: '공급자(판매처) 상호명, 없으면 빈 문자열',
      },
      date: {
        type: Type.STRING,
        description: '거래일자 YYYY-MM-DD, 없으면 빈 문자열',
      },
      items: {
        type: Type.ARRAY,
        description: '표의 모든 상품 행 목록',
        items: {
          type: Type.OBJECT,
          properties: {
            productName: { type: Type.STRING },
            quantity: { type: Type.NUMBER },
            unitPrice: { type: Type.NUMBER },
            totalPrice: { type: Type.NUMBER },
          },
          required: ['productName', 'quantity', 'unitPrice', 'totalPrice'],
        },
      },
    },
    required: ['supplier', 'date', 'items'],
  };

  const candidates: Array<{
    model: string;
    thinkingLevel?: ThinkingLevel;
    timeoutMs: number;
    delayMs?: number;
    onlyAfterFastError?: boolean;
  }> = [
    { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW, timeoutMs: 25000 },
    { model: 'gemini-3.1-flash-lite', timeoutMs: 25000 },
    {
      model: 'gemini-4-hydrogen',
      thinkingLevel: ThinkingLevel.LOW,
      timeoutMs: 25000,
      delayMs: 1000,
      onlyAfterFastError: true,
    },
  ];
  let responseText = '';
  let lastModelErr: unknown = null;
  let hadTimeoutError = false;

  for (let i = 0; i < candidates.length; i++) {
    const { model, thinkingLevel, timeoutMs, delayMs, onlyAfterFastError } = candidates[i];
    if (onlyAfterFastError && hadTimeoutError) {
      break;
    }
    if (delayMs) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
    const startedAt = Date.now();
    let timeoutId: ReturnType<typeof setTimeout> | null = null;
    try {
      const callPromise = ai.models.generateContent({
        model,
        contents: { parts: [imagePart, { text: promptText }] },
        config: {
          ...(thinkingLevel ? { thinkingConfig: { thinkingLevel } } : {}),
          systemInstruction:
            '한국 거래명세서 OCR 추출기입니다. 상단 공급자 상호(supplier), 날짜(date), 모든 상품 행(items)만 순수 JSON으로 반환합니다.',
          responseMimeType: 'application/json',
          responseSchema: invoiceSchema,
        },
      });

      const timeoutPromise = new Promise<never>((_resolve, reject) => {
        timeoutId = setTimeout(() => {
          reject(
            new Error(`AI_TIMEOUT (${model}): 응답 시간이 ${Math.round(timeoutMs / 1000)}초를 초과했습니다.`)
          );
        }, timeoutMs);
      });

      const response = await Promise.race([callPromise, timeoutPromise]);
      responseText = response.text ?? '';
      lastModelErr = null;
      break;
    } catch (err) {
      lastModelErr = err;
      const elapsed = Date.now() - startedAt;
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('AI_TIMEOUT')) {
        hadTimeoutError = true;
      }
      console.warn(`[scan-invoice] ${model} failed in ${elapsed}ms:`, msg);
      const isTransient =
        msg.includes('503') ||
        msg.includes('429') ||
        msg.includes('UNAVAILABLE') ||
        msg.includes('RESOURCE_EXHAUSTED') ||
        msg.includes('AI_TIMEOUT');
      if (!isTransient || i === candidates.length - 1) {
        break;
      }
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
    }
  }

  if (lastModelErr) {
    const rawErrMsg =
      lastModelErr instanceof Error ? lastModelErr.message : String(lastModelErr);
    if (
      rawErrMsg.includes('API_KEY_INVALID') ||
      rawErrMsg.includes('API key not valid') ||
      rawErrMsg.includes('PERMISSION_DENIED') ||
      rawErrMsg.includes('403')
    ) {
      throw new Error(
        'API 키 인증 단계 오류: Settings > Secrets 패널에서 Gemini API 키가 올바르게 설정되어 있는지 확인해 주세요.'
      );
    }
    if (rawErrMsg.includes('AI_TIMEOUT')) {
      throw new Error(
        'AI 응답 시간 초과: 현재 AI 서버 응답이 지연되고 있습니다. 잠시 후 다시 시도해 주세요.'
      );
    }
    if (
      rawErrMsg.includes('503') ||
      rawErrMsg.includes('429') ||
      rawErrMsg.includes('UNAVAILABLE') ||
      rawErrMsg.includes('RESOURCE_EXHAUSTED')
    ) {
      throw new Error(
        'AI 서버 일시 혼잡(503): 현재 요청이 많아 명세서 분석이 지연되고 있습니다. 잠시 후 다시 시도해 주세요.'
      );
    }
    throw new Error(`AI 모델 호출 단계 오류: ${rawErrMsg}`);
  }

  const fallbackDate = sanitizeIsoDate(defaultDate, '');
  return parseInvoicePayload(responseText, fallbackDate);
}
