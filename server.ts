import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createEmptyState } from './src/data/seedData.ts';
import type { AppState } from './src/types.ts';
import { scanInvoiceOnServer } from './server/geminiClient.ts';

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
    const initial = createEmptyState();
    fs.writeFileSync(DATA_FILE, JSON.stringify(initial, null, 2), 'utf-8');
    return initial;
  }
  try {
    const raw = fs.readFileSync(DATA_FILE, 'utf-8');
    const parsed = JSON.parse(raw) as AppState;
    if (!Array.isArray(parsed.machines) || parsed.machines.length < 1) {
      const fallback = createEmptyState();
      fs.writeFileSync(DATA_FILE, JSON.stringify(fallback, null, 2), 'utf-8');
      return fallback;
    }
    return parsed;
  } catch {
    const fallback = createEmptyState();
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
  app.use(express.json({ limit: '25mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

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
      const body = req.body as {
        imageBase64?: unknown;
        mimeType?: unknown;
        defaultDate?: unknown;
      } | undefined;

      if (!body || typeof body.imageBase64 !== 'string' || !body.imageBase64.trim()) {
        res.status(400).json({ error: '분석할 명세서 이미지 데이터가 전달되지 않았습니다.' });
        return;
      }

      const result = await scanInvoiceOnServer({
        imageBase64: body.imageBase64,
        mimeType: typeof body.mimeType === 'string' ? body.mimeType : undefined,
        defaultDate: typeof body.defaultDate === 'string' ? body.defaultDate : undefined,
      });

      res.json(result);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : '명세서 이미지 분석 중 서버 오류가 발생했습니다.';
      res.status(500).json({ error: message });
    }
  });

  app.all('/api/{*splat}', (req, res) => {
    res.status(404).json({ error: `존재하지 않는 API 경로입니다: ${req.method} ${req.path}` });
  });

  app.use(
    (
      err: unknown,
      req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ) => {
      if (req.path.startsWith('/api/')) {
        const status =
          typeof (err as { status?: unknown })?.status === 'number'
            ? ((err as { status: number }).status)
            : 500;
        const message =
          err instanceof Error ? err.message : '서버 요청 처리 중 오류가 발생했습니다.';
        res.status(status).json({ error: message });
        return;
      }
      next(err);
    }
  );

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
