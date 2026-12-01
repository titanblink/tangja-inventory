import type { IncomingMessage, ServerResponse } from 'node:http';

export type ApiRequest = IncomingMessage & {
  body?: unknown;
};

export function sendJson(res: ServerResponse, statusCode: number, payload: unknown): void {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(payload));
}

export async function readJsonBody<T = Record<string, unknown>>(
  req: ApiRequest,
  maxBytes = 25 * 1024 * 1024
): Promise<T | undefined> {
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === 'string') {
      if (!req.body.trim()) return undefined;
      return JSON.parse(req.body) as T;
    }
    if (Buffer.isBuffer(req.body)) {
      const raw = req.body.toString('utf-8').trim();
      return raw ? (JSON.parse(raw) as T) : undefined;
    }
    if (typeof req.body === 'object') {
      return req.body as T;
    }
  }

  const chunks: Buffer[] = [];
  let totalBytes = 0;

  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += buf.length;
    if (totalBytes > maxBytes) {
      const err = new Error('요청 본문 크기가 허용 한도를 초과했습니다.') as Error & {
        status?: number;
      };
      err.status = 413;
      throw err;
    }
    chunks.push(buf);
  }

  const rawText = Buffer.concat(chunks).toString('utf-8').trim();
  if (!rawText) {
    return undefined;
  }

  return JSON.parse(rawText) as T;
}
