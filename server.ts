import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Type } from '@google/genai';
import { createInitialSeedState } from './src/data/seedData.ts';
import { parseInvoiceAiResponse, sanitizeIsoDate } from './src/utils/invoiceParser.ts';
import type { AppState, ScannedInvoiceResult } from './src/types.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function resolvePort(): number {
  const portIdx = process.argv.indexOf('--port');
  if (portIdx !== -1 && process.argv[portIdx + 1]) {
    const cliPort = Number(process.argv[portIdx + 1]);
    if (Number.isFinite(cliPort) && cliPort > 0) return cliPort;
  }
  if (process.env.DEFAULT_APP_PORT) {
    const defaultPort = Number(process.env.DEFAULT_APP_PORT);
    if (Number.isFinite(defaultPort) && defaultPort > 0) return defaultPort;
  }
  if (process.env.PORT && process.env.PORT !== process.env.NGINX_PORT) {
    const envPort = Number(process.env.PORT);
    if (Number.isFinite(envPort) && envPort > 0) return envPort;
  }
  return 3000;
}

const PORT = resolvePort();
const DATA_DIR = path.resolve(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'arcade-state.json');

function ensureDataFile(): AppState {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(DATA_FILE)) {
    const initial = createInitialSeedState();
    fs.writeFileSync(DATA_FILE, JSON.stringify(initial, null, 2), 'utf-8');
    return initial;
  }
  try {
    const raw = fs.readFileSync(DATA_FILE, 'utf-8');
    const parsed = JSON.parse(raw) as AppState;
    if (!Array.isArray(parsed.machines) || parsed.machines.length < 1) {
      const fallback = createInitialSeedState();
      fs.writeFileSync(DATA_FILE, JSON.stringify(fallback, null, 2), 'utf-8');
      return fallback;
    }
    return parsed;
  } catch {
    const fallback = createInitialSeedState();
    fs.writeFileSync(DATA_FILE, JSON.stringify(fallback, null, 2), 'utf-8');
    return fallback;
  }
}

function saveDataFile(state: AppState) {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  fs.writeFileSync(DATA_FILE, JSON.stringify(state, null, 2), 'utf-8');
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '15mb' }));

  app.get('/api/state', (_req, res) => {
    try {
      const state = ensureDataFile();
      res.json(state);
    } catch (err) {
      const message = err instanceof Error ? err.message : '상태를 불러오지 못했습니다.';
      res.status(500).json({ error: message });
    }
  });

  app.put('/api/state', (req, res) => {
    try {
      const nextState = req.body as AppState;
      if (!nextState || !Array.isArray(nextState.machines) || nextState.machines.length < 1) {
        res.status(400).json({ error: '올바르지 않은 매장 데이터 형식입니다.' });
        return;
      }
      saveDataFile(nextState);
      res.json({ ok: true });
    } catch (err) {
      const message = err instanceof Error ? err.message : '데이터 저장 중 오류가 발생했습니다.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/scan-invoice', async (req, res) => {
    try {
      const { imageBase64, mimeType, defaultDate } = req.body as {
        imageBase64?: string;
        mimeType?: string;
        defaultDate?: string;
      };

      if (!imageBase64 || typeof imageBase64 !== 'string' || !imageBase64.trim()) {
        res.status(400).json({
          error: '요청 검증 단계 오류: 분석할 명세서 이미지 데이터가 비어 있습니다.',
        });
        return;
      }

      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) {
        res.status(500).json({
          error:
            '환경 설정 단계 오류: GEMINI_API_KEY가 설정되어 있지 않습니다. Settings > Secrets에서 API 키를 확인해주세요.',
        });
        return;
      }

      const trimmedImage = imageBase64.trim();
      const commaIdx = trimmedImage.indexOf(',');
      const cleanBase64 = commaIdx !== -1 ? trimmedImage.slice(commaIdx + 1).trim() : trimmedImage;

      if (!cleanBase64) {
        res.status(400).json({
          error: '이미지 데이터 추출 단계 오류: 유효한 Base64 이미지 본문이 없습니다.',
        });
        return;
      }

      let resolvedMime = typeof mimeType === 'string' && mimeType.trim() ? mimeType.trim() : 'image/jpeg';
      if (trimmedImage.startsWith('data:')) {
        const semiIdx = trimmedImage.indexOf(';');
        if (semiIdx > 5 && (commaIdx === -1 || semiIdx < commaIdx)) {
          const extractedMime = trimmedImage.slice(5, semiIdx).trim();
          if (extractedMime) resolvedMime = extractedMime;
        }
      }

      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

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
        console.error('Gemini model error:', rawErrMsg);
        res.status(502).json({
          error: `AI 모델 호출 단계 오류: ${rawErrMsg}`,
        });
        return;
      }

      const items = parseInvoiceAiResponse(responseText);
      const result: ScannedInvoiceResult = {
        supplier: '',
        date: sanitizeIsoDate(defaultDate, ''),
        items,
      };

      res.json(result);
    } catch (err) {
      console.error('Invoice scan error:', err);
      const message =
        err instanceof Error
          ? err.message
          : '명세서 이미지를 분석하는 중 알 수 없는 오류가 발생했습니다.';
      res.status(500).json({ error: message });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`CraneNote server running at http://localhost:${PORT}`);
  });
}

startServer();
