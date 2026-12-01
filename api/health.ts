import type { ApiRequest } from './_utils.ts';
import { sendJson } from './_utils.ts';
import type { ServerResponse } from 'node:http';

export default function handler(req: ApiRequest, res: ServerResponse): void {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }
  sendJson(res, 200, { ok: true });
}
