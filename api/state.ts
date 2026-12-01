import fs from 'node:fs';
import type { ServerResponse } from 'node:http';
import path from 'node:path';
import { createEmptyState } from '../src/data/seedData.ts';
import type { AppState } from '../src/types.ts';
import type { ApiRequest } from './_utils.ts';
import { readJsonBody, sendJson } from './_utils.ts';

function resolveDataFilePath(): string {
  if (process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME) {
    return '/tmp/cranenote-arcade-state.json';
  }
  return path.resolve(process.cwd(), 'data', 'arcade-state.json');
}

function readStateSafe(): AppState {
  const filePath = resolveDataFilePath();
  if (!fs.existsSync(filePath)) {
    return createEmptyState();
  }
  try {
    const raw = fs.readFileSync(filePath, 'utf-8');
    const parsed = JSON.parse(raw) as AppState;
    if (!parsed || !Array.isArray(parsed.machines) || parsed.machines.length < 1) {
      return createEmptyState();
    }
    return parsed;
  } catch {
    return createEmptyState();
  }
}

function writeStateSafe(nextState: AppState): void {
  const filePath = resolveDataFilePath();
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  fs.writeFileSync(filePath, JSON.stringify(nextState, null, 2), 'utf-8');
}

export default async function handler(req: ApiRequest, res: ServerResponse): Promise<void> {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  if (req.method === 'GET') {
    try {
      const state = readStateSafe();
      sendJson(res, 200, state);
    } catch (err) {
      const message = err instanceof Error ? err.message : '상태를 불러오지 못했습니다.';
      sendJson(res, 500, { error: message });
    }
    return;
  }

  if (req.method === 'PUT' || req.method === 'POST') {
    try {
      const nextState = await readJsonBody<AppState>(req, 10 * 1024 * 1024);
      if (!nextState || !Array.isArray(nextState.machines) || nextState.machines.length < 1) {
        sendJson(res, 400, { error: '올바르지 않은 매장 데이터 형식입니다.' });
        return;
      }
      try {
        writeStateSafe(nextState);
      } catch {
        // Serverless /tmp may be ephemeral or read-only in constrained sandboxes; client persists in localStorage/Firestore
      }
      sendJson(res, 200, { ok: true });
    } catch (err) {
      const status =
        typeof (err as { status?: unknown })?.status === 'number'
          ? (err as { status: number }).status
          : 500;
      const message =
        err instanceof Error ? err.message : '데이터 저장 중 오류가 발생했습니다.';
      sendJson(res, status, { error: message });
    }
    return;
  }

  sendJson(res, 405, { error: `허용되지 않은 HTTP 메서드입니다: ${req.method || 'UNKNOWN'}` });
}
