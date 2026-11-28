import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Type } from '@google/genai';
import { createInitialSeedState } from './src/data/seedData.ts';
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

      if (!imageBase64) {
        res.status(400).json({ error: '분석할 명세서 이미지 데이터가 없습니다.' });
        return;
      }

      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) {
        res.status(500).json({
          error: 'GEMINI_API_KEY가 설정되어 있지 않습니다. Settings > Secrets에서 API 키를 확인해주세요.',
        });
        return;
      }

      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      const cleanBase64 = imageBase64.includes(',')
        ? imageBase64.split(',')[1]
        : imageBase64;

      const imagePart = {
        inlineData: {
          mimeType: mimeType || 'image/jpeg',
          data: cleanBase64,
        },
      };

      const promptText = `다음은 인형뽑기 오락실에 납품된 거래명세서 또는 사입 영수증 이미지입니다.
이미지에서 거래처명(supplier), 거래일자(date, YYYY-MM-DD 형식, 불분명하면 "${defaultDate || ''}"), 그리고 각 품목의 제품명(productName), 수량(quantity), 단가(unitPrice), 총금액(totalAmount)을 정확히 추출하세요.
규칙:
1. 수량, 단가, 총금액은 쉼표 없는 순수 정수 숫자로 반환하세요.
2. 명세서에 단가나 총금액 중 하나만 있으면 quantity * unitPrice = totalAmount가 맞도록 보정하세요.
3. 부가세(VAT)나 합계 행, 배송비 행이 품목으로 잘못 섞이지 않도록 실제 사입 제품 품목만 추출하세요.
4. 한국어 제품명을 명확하게 정리하세요.`;

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: { parts: [imagePart, { text: promptText }] },
        config: {
          systemInstruction:
            '당신은 한국 소매/오락실 도매 거래명세서 OCR 회계 전문가입니다. 이미지에서 제품명, 수량, 단가, 금액을 오차 없이 구조화된 JSON으로 추출합니다.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              supplier: {
                type: Type.STRING,
                description: '거래처(공급자) 상호명. 인식 불가 시 빈 문자열',
              },
              date: {
                type: Type.STRING,
                description: '거래 일자 (YYYY-MM-DD 형식)',
              },
              items: {
                type: Type.ARRAY,
                description: '추출된 사입 제품 목록',
                items: {
                  type: Type.OBJECT,
                  properties: {
                    productName: {
                      type: Type.STRING,
                      description: '제품명',
                    },
                    quantity: {
                      type: Type.INTEGER,
                      description: '수량 (개)',
                    },
                    unitPrice: {
                      type: Type.INTEGER,
                      description: '개당 단가 (원)',
                    },
                    totalAmount: {
                      type: Type.INTEGER,
                      description: '합계 금액 (원)',
                    },
                  },
                  required: ['productName', 'quantity', 'unitPrice', 'totalAmount'],
                },
              },
            },
            required: ['supplier', 'date', 'items'],
          },
        },
      });

      const rawJson = (response.text ?? '{}').trim();
      const parsed = JSON.parse(rawJson) as Partial<ScannedInvoiceResult>;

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

      const result: ScannedInvoiceResult = {
        supplier: typeof parsed.supplier === 'string' ? parsed.supplier.trim() : '',
        date:
          typeof parsed.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(parsed.date.trim())
            ? parsed.date.trim()
            : defaultDate || '',
        items: sanitizedItems,
      };

      res.json(result);
    } catch (err) {
      console.error('Invoice scan error:', err);
      const message =
        err instanceof Error
          ? `명세서 분석 실패: ${err.message}`
          : '명세서 이미지를 분석하는 중 오류가 발생했습니다.';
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
