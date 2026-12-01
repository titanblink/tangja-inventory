import type { ServerResponse } from 'node:http';
import { scanInvoiceOnServer } from '../server/geminiClient.ts';
import type { ApiRequest } from './_utils.ts';
import { readJsonBody, sendJson } from './_utils.ts';

export const config = {
  maxDuration: 60,
};

export default async function handler(req: ApiRequest, res: ServerResponse): Promise<void> {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  if (req.method !== 'POST') {
    sendJson(res, 405, {
      error: `명세서 분석 요청은 POST 메서드만 지원합니다. (현재: ${req.method || 'UNKNOWN'})`,
    });
    return;
  }

  try {
    let body:
      | {
          imageBase64?: unknown;
          mimeType?: unknown;
          defaultDate?: unknown;
        }
      | undefined;

    try {
      body = await readJsonBody(req, 25 * 1024 * 1024);
    } catch (parseErr) {
      const status =
        typeof (parseErr as { status?: unknown })?.status === 'number'
          ? (parseErr as { status: number }).status
          : 400;
      const message =
        parseErr instanceof Error
          ? parseErr.message
          : '요청 JSON 본문을 해석하지 못했습니다.';
      sendJson(res, status, { error: message });
      return;
    }

    if (!body || typeof body.imageBase64 !== 'string' || !body.imageBase64.trim()) {
      sendJson(res, 400, { error: '분석할 명세서 이미지 데이터가 전달되지 않았습니다.' });
      return;
    }

    const result = await scanInvoiceOnServer({
      imageBase64: body.imageBase64,
      mimeType: typeof body.mimeType === 'string' ? body.mimeType : undefined,
      defaultDate: typeof body.defaultDate === 'string' ? body.defaultDate : undefined,
    });

    sendJson(res, 200, result);
  } catch (err) {
    const message =
      err instanceof Error ? err.message : '명세서 이미지 분석 중 서버 오류가 발생했습니다.';
    sendJson(res, 500, { error: message });
  }
}
