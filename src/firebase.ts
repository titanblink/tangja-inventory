import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import { getAI, getGenerativeModel, GoogleAIBackend, Schema } from 'firebase/ai';
import firebaseConfig from '../firebase-applet-config.json';
import type { ScannedInvoiceResult } from './types';

export const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

// Firebase AI Logic initialization (Gemini Developer API backend)
export const firebaseAI = getAI(app, { backend: new GoogleAIBackend() });

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testFirestoreConnection(): Promise<boolean> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
      return false;
    }
    return true;
  }
}

const invoiceSchema = Schema.object({
  properties: {
    supplier: Schema.string({
      description: '거래처(공급자) 상호명. 인식 불가 시 빈 문자열',
    }),
    date: Schema.string({
      description: '거래 일자 (YYYY-MM-DD 형식)',
    }),
    items: Schema.array({
      description: '추출된 사입 제품 목록',
      items: Schema.object({
        properties: {
          productName: Schema.string({ description: '제품명' }),
          quantity: Schema.integer({ description: '수량 (개)' }),
          unitPrice: Schema.integer({ description: '개당 단가 (원)' }),
          totalAmount: Schema.integer({ description: '합계 금액 (원)' }),
        },
      }),
    }),
  },
});

export async function scanInvoiceWithFirebaseAI(
  imageBase64: string,
  mimeType: string,
  defaultDate: string
): Promise<ScannedInvoiceResult> {
  const cleanBase64 = imageBase64.includes(',')
    ? imageBase64.split(',')[1]
    : imageBase64;

  const model = getGenerativeModel(firebaseAI, {
    model: 'gemini-2.5-flash',
    systemInstruction:
      '당신은 한국 소매/오락실 도매 거래명세서 OCR 회계 전문가입니다. 이미지에서 제품명, 수량, 단가, 금액을 오차 없이 구조화된 JSON으로 추출합니다.',
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: invoiceSchema,
    },
  });

  const prompt = `다음은 인형뽑기 오락실에 납품된 거래명세서 또는 사입 영수증 이미지입니다.
이미지에서 거래처명(supplier), 거래일자(date, YYYY-MM-DD 형식, 불분명하면 "${defaultDate}"), 그리고 각 품목의 제품명(productName), 수량(quantity), 단가(unitPrice), 총금액(totalAmount)을 정확히 추출하세요.
규칙:
1. 수량, 단가, 총금액은 쉼표 없는 순수 정수 숫자로 반환하세요.
2. 부가세(VAT)나 합계 행, 배송비 행이 품목으로 잘못 섞이지 않도록 실제 사입 제품 품목만 추출하세요.`;

  const result = await model.generateContent([
    {
      type: 'inlineData',
      inlineData: {
        data: cleanBase64,
        mimeType: mimeType || 'image/jpeg',
      },
    },
    prompt,
  ]);

  const rawText = result.response.text().trim();
  const parsed = JSON.parse(rawText) as Partial<ScannedInvoiceResult>;

  const sanitizedItems = Array.isArray(parsed.items)
    ? parsed.items
        .filter((item) => item && typeof item.productName === 'string' && item.productName.trim())
        .map((item) => {
          const qty = Math.max(1, Math.round(Number(item.quantity) || 1));
          const unit = Math.max(0, Math.round(Number(item.unitPrice) || 0));
          const total = Math.max(0, Math.round(Number(item.totalAmount) || qty * unit));
          const finalUnit = unit > 0 ? unit : qty > 0 ? Math.round(total / qty) : 0;
          return {
            productName: item.productName.trim(),
            quantity: qty,
            unitPrice: finalUnit,
            totalAmount: total > 0 ? total : qty * finalUnit,
          };
        })
    : [];

  return {
    supplier: typeof parsed.supplier === 'string' ? parsed.supplier.trim() : '',
    date:
      typeof parsed.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(parsed.date.trim())
        ? parsed.date.trim()
        : defaultDate,
    items: sanitizedItems,
  };
}
