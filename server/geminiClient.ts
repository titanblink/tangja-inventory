import { GoogleGenAI, Type } from '@google/genai';
import type { ScannedInvoiceResult } from '../src/types.ts';
import { parseInvoiceAiResponse, sanitizeIsoDate } from '../src/utils/invoiceParser.ts';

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

  const promptText = `이미지는 거래명세서 또는 영수증이야. 회사마다 열 순서와 표기 방식이 다를 수 있어.
각 상품 행을 읽어서 아래 4개 필드만 가진 JSON 배열로 추출해.

필드 정의:
- productName: 제품명 (문자열. 괄호 안 규격/입수 정보 포함 가능, 합계/부가세/결제 관련 행은 제외)
- quantity: 수량 (숫자. 쉼표/단위 제거, 없으면 0 또는 null)
- unitPrice: 단가 (숫자. 쉼표/단위 제거, 없으면 null)
- totalPrice: 총금액 (숫자. 쉼표/단위 제거, 없으면 null)

규칙:
- 열의 왼쪽/오른쪽 위치가 달라도 문맥과 숫자로 제품명, 수량, 단가, 총금액을 구분해.
- '합계', '실물합계', '공급가액', '부가세', '받을금액', '카드', '현금', '거스름돈', '소계' 행은 절대 포함하지 마.
- 설명 문장이나 마크다운 코드블록(\`\`\`json 등) 없이 순수 JSON 배열만 출력해.`;

  const maxAttempts = 3;
  let responseText = '';
  let lastModelErr: unknown = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: { parts: [imagePart, { text: promptText }] },
        config: {
          systemInstruction:
            '당신은 한국 도매 거래명세서·영수증 OCR 추출기입니다. 설명 문장이나 마크다운 코드블록 없이 순수 JSON 배열만 반환합니다.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                productName: {
                  type: Type.STRING,
                  description: '제품명 (합계/부가세/결제 관련 행 제외)',
                },
                quantity: {
                  type: Type.NUMBER,
                  nullable: true,
                  description: '수량 (숫자, 없으면 0 또는 null)',
                },
                unitPrice: {
                  type: Type.NUMBER,
                  nullable: true,
                  description: '단가 (숫자, 없으면 null)',
                },
                totalPrice: {
                  type: Type.NUMBER,
                  nullable: true,
                  description: '총금액 (숫자, 없으면 null)',
                },
              },
            },
          },
        },
      });

      responseText = response.text ?? '';
      lastModelErr = null;
      break;
    } catch (err) {
      lastModelErr = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isTransient =
        msg.includes('503') ||
        msg.includes('429') ||
        msg.includes('UNAVAILABLE') ||
        msg.includes('RESOURCE_EXHAUSTED');
      if (!isTransient || attempt === maxAttempts) {
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, attempt * 1200));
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
    throw new Error(`AI 모델 호출 단계 오류: ${rawErrMsg}`);
  }

  const items = parseInvoiceAiResponse(responseText);
  return {
    supplier: '',
    date: sanitizeIsoDate(defaultDate, ''),
    items,
  };
}
