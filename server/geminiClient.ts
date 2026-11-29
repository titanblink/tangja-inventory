import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type { ScannedInvoiceResult } from '../src/types.ts';
import { parseInvoicePayload, sanitizeIsoDate } from '../src/utils/invoiceParser.ts';

let cachedClient: GoogleGenAI | null = null;
let cachedApiKey = '';

function getServerGeminiClient(): GoogleGenAI {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY 환경변수가 설정되지 않았습니다. Settings > Secrets 패널에서 Gemini API 키를 확인해 주세요.'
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

  const promptText = `이미지는 한국 거래명세서 또는 영수증이야. 회사마다 양식과 열 순서가 다를 수 있어.
이미지 맨 위(제목/상단 헤더/공급자 정보)와 품목 표 전체를 끝까지 꼼꼼히 읽어서 아래 JSON 객체 형식으로 추출해.

출력 JSON 필드 정의:
- supplier: 거래명세서 맨 위 또는 '공급자(판매처/발행처)' 칸에 적힌 거래처·상호명 (문자열. 예: "(주)해피토이", "OO유통". '공급받는자'가 아니라 물건을 판매·발행한 거래처 상호를 우선 추출하고, 없으면 "")
- date: 명세서 상단 작성일자/거래일자 (YYYY-MM-DD 형식 문자열, 없으면 "")
- items: 상품 행 배열. 명세서 표의 첫 번째 줄부터 마지막 줄까지 10개든 30개든 단 한 줄도 빠뜨리지 말고 모든 상품 행을 순서대로 전부 추출해.
  각 item은 아래 4개 필드만 가져야 해:
  - productName: 제품명 (문자열. 괄호 안 규격/입수 정보 포함 가능, 합계/부가세/결제 관련 행은 제외)
  - quantity: 수량 (숫자. 쉼표/단위 제거, 없으면 0)
  - unitPrice: 단가 (숫자. 쉼표/단위 제거, 없으면 0)
  - totalPrice: 총금액 (숫자. 쉼표/단위 제거, 없으면 0)

중요 규칙:
- 절대 첫 1~2개 품목만 추출하고 멈추지 마. 표에 있는 모든 품목을 끝까지 전부 items 배열에 넣어.
- 열의 왼쪽/오른쪽 위치가 달라도 문맥과 숫자로 제품명, 수량, 단가, 총금액을 구분해.
- '합계', '실물합계', '공급가액', '부가세', '받을금액', '카드', '현금', '거스름돈', '소계' 행은 절대 items에 포함하지 마.
- 설명 문장이나 마크다운 코드블록(\`\`\`json 등) 없이 순수 JSON 객체만 출력해.`;

  const invoiceSchema = {
    type: Type.OBJECT,
    properties: {
      supplier: {
        type: Type.STRING,
        description: '명세서 상단 또는 공급자 칸의 거래처·상호명 (없으면 빈 문자열)',
      },
      date: {
        type: Type.STRING,
        description: '명세서 발행일·거래일자 YYYY-MM-DD (없으면 빈 문자열)',
      },
      items: {
        type: Type.ARRAY,
        description: '표의 첫 번째 줄부터 마지막 줄까지 누락 없이 추출한 모든 상품 행 목록',
        items: {
          type: Type.OBJECT,
          properties: {
            productName: {
              type: Type.STRING,
              description: '제품명 (합계/부가세/결제 관련 행 제외)',
            },
            quantity: {
              type: Type.NUMBER,
              description: '수량 (숫자, 없으면 0)',
            },
            unitPrice: {
              type: Type.NUMBER,
              description: '단가 (숫자, 없으면 0)',
            },
            totalPrice: {
              type: Type.NUMBER,
              description: '총금액 (숫자, 없으면 0)',
            },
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
  }> = [
    { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.MEDIUM },
    { model: 'gemini-3.1-flash-lite' },
  ];
  const attemptTimeoutMs = 25000;
  let responseText = '';
  let lastModelErr: unknown = null;

  for (let i = 0; i < candidates.length; i++) {
    const { model, thinkingLevel } = candidates[i];
    const startedAt = Date.now();
    let timeoutId: ReturnType<typeof setTimeout> | null = null;
    try {
      const callPromise = ai.models.generateContent({
        model,
        contents: { parts: [imagePart, { text: promptText }] },
        config: {
          ...(thinkingLevel ? { thinkingConfig: { thinkingLevel } } : {}),
          systemInstruction:
            '당신은 한국 도매 거래명세서·영수증 정밀 OCR 추출기입니다. 상단 거래처명(공급자 상호)과 표의 모든 품목 행을 첫 줄부터 마지막 줄까지 빠짐없이 JSON으로 추출합니다.',
          responseMimeType: 'application/json',
          responseSchema: invoiceSchema,
        },
      });

      const timeoutPromise = new Promise<never>((_resolve, reject) => {
        timeoutId = setTimeout(() => {
          reject(new Error(`AI_TIMEOUT (${model}): 응답 시간이 25초를 초과했습니다.`));
        }, attemptTimeoutMs);
      });

      const response = await Promise.race([callPromise, timeoutPromise]);
      responseText = response.text ?? '';
      lastModelErr = null;
      break;
    } catch (err) {
      lastModelErr = err;
      const elapsed = Date.now() - startedAt;
      const msg = err instanceof Error ? err.message : String(err);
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
