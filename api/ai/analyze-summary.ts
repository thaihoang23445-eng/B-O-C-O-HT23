import { analyzeSummaryReportWithGemini } from './summaryAnalyzer';

interface ServerlessRequest {
  method?: string;
  headers?: Record<string, string | string[] | undefined>;
  body?: unknown;
}

interface ServerlessResponse {
  setHeader(name: string, value: string): void;
  status(code: number): ServerlessResponse;
  json(payload: unknown): void;
}

export default async function handler(req: ServerlessRequest, res: ServerlessResponse) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    res.status(405).json({ error: 'Method not allowed.' });
    return;
  }

  const body =
    req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : null;
  const snapshot =
    body?.snapshot && typeof body.snapshot === 'object'
      ? (body.snapshot as Record<string, unknown>)
      : null;

  if (!snapshot) {
    res.status(400).json({ error: 'Thiếu dữ liệu báo cáo tổng hợp để phân tích.' });
    return;
  }

  const outcome = await analyzeSummaryReportWithGemini(snapshot);
  if (outcome.data) {
    res.status(200).json({ ok: true, analysis: outcome.data });
    return;
  }
  res.status(outcome.status || 500).json({ error: outcome.error || 'Lỗi phân tích AI.' });
}
