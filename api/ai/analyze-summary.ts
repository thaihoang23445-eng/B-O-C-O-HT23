import { GoogleGenAI } from '@google/genai';

export const maxDuration = 60;

export interface SummaryAiStaffEvaluation {
  name: string;
  status: 'top' | 'on_track' | 'needs_support';
  summary: string;
}

export interface SummaryAiActionItem {
  priority: 'high' | 'medium';
  action: string;
  expectedImpact: string;
}

export interface SummaryAiBossBriefSection {
  title: string;
  bullets: string[];
}

export interface SummaryAiBossBrief {
  greeting: string;
  headline: string;
  sections: SummaryAiBossBriefSection[];
  closing: string;
}

export interface SummaryAiAnalysisResult {
  executiveSummary: string;
  overallRating: 'excellent' | 'good' | 'warning' | 'critical';
  overallVerdictLabel: string;
  highlights: string[];
  risksAndGaps: string[];
  staffEvaluation: SummaryAiStaffEvaluation[];
  productAndInventoryInsights: string[];
  kpiEvaluation: string[];
  actionPlan: SummaryAiActionItem[];
  bossBrief: SummaryAiBossBrief;
  bossPresentationScript: string;
  generatedAt: string;
}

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

const ANALYSIS_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    executiveSummary: {
      type: 'string',
      description:
        'Tóm tắt điều hành súc tích đúng 2-3 câu ngắn bằng tiếng Việt chuyên nghiệp về doanh thu, tiến độ target và dự kiến về đích. Không viết dài dòng.',
    },
    overallRating: {
      type: 'string',
      enum: ['excellent', 'good', 'warning', 'critical'],
      description:
        'Mức đánh giá tổng thể: excellent (vượt tiến độ rõ rệt), good (bám sát mục tiêu), warning (đang chậm nhẹ cần đẩy mạnh), critical (nguy cơ hụt target lớn cần can thiệp gấp).',
    },
    overallVerdictLabel: {
      type: 'string',
      description:
        'Nhãn ngắn gọn 3-5 từ thể hiện trạng thái tổng quan (ví dụ: Đang vượt tiến độ, Bám sát mục tiêu, Cần tăng tốc gấp, Nguy cơ hụt target).',
    },
    highlights: {
      type: 'array',
      items: { type: 'string' },
      description:
        '3 đến 4 ý điểm sáng ngắn gọn (mỗi ý 1 câu, tối đa 22 từ, có dẫn chứng số liệu chính xác). Dùng định dạng "Tiêu đề ngắn: nội dung có số liệu".',
    },
    risksAndGaps: {
      type: 'array',
      items: { type: 'string' },
      description:
        '3 đến 4 ý điểm nghẽn/rủi ro ngắn gọn (mỗi ý 1 câu, tối đa 22 từ, kèm số liệu cụ thể). Dùng định dạng "Tiêu đề ngắn: nội dung có số liệu".',
    },
    staffEvaluation: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Tên nhân viên đúng như trong dữ liệu.' },
          status: {
            type: 'string',
            enum: ['top', 'on_track', 'needs_support'],
            description: 'top (dẫn đầu), on_track (ổn định), needs_support (cần hỗ trợ đẩy số).',
          },
          summary: {
            type: 'string',
            description:
              'Nhận xét cực ngắn gọn đúng 1 câu (tối đa 22 từ) về điểm mạnh hoặc điều cần cải thiện của nhân viên này (không lặp lại dài dòng toàn bộ bảng số).',
          },
        },
        required: ['name', 'status', 'summary'],
      },
      description: 'Đánh giá từng nhân viên bán hàng có trong báo cáo (không bịa thêm nhân viên).',
    },
    productAndInventoryInsights: {
      type: 'array',
      items: { type: 'string' },
      description:
        '2 đến 4 ý ngắn gọn (mỗi ý 1 câu) về nhóm hàng bán chạy, mã bán chạy và hàng bán chậm/tồn lâu ngày (nếu có).',
    },
    kpiEvaluation: {
      type: 'array',
      items: { type: 'string' },
      description:
        '2 đến 4 ý ngắn gọn (mỗi ý 1 câu) về tiến độ KPI hoạt động (review, TikTok, livestream, combo, voucher, thu cũ đổi mới...).',
    },
    actionPlan: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          priority: {
            type: 'string',
            enum: ['high', 'medium'],
            description: 'Mức độ ưu tiên.',
          },
          action: {
            type: 'string',
            description: 'Hành động cụ thể, ngắn gọn (1 câu) để triển khai tại cửa hàng.',
          },
          expectedImpact: {
            type: 'string',
            description: 'Kết quả kỳ vọng ngắn gọn (1 câu).',
          },
        },
        required: ['priority', 'action', 'expectedImpact'],
      },
      description: '3 đến 4 đề xuất hành động cụ thể để trình sếp phê duyệt hoặc cam kết triển khai.',
    },
    bossBrief: {
      type: 'object',
      description:
        'Nội dung bài trình bày gửi Sếp chia thành từng mục rõ ràng để hệ thống định dạng xuống dòng chuẩn đẹp khi gửi Zalo/Email hoặc trình chiếu họp.',
      properties: {
        greeting: {
          type: 'string',
          description:
            'Câu chào ngắn gọn lịch sự (1 dòng), ví dụ: "Em xin gửi Anh/Chị báo cáo nhanh tình hình kinh doanh HT23 tháng 12/2026 tính đến ngày 23/12:"',
        },
        headline: {
          type: 'string',
          description:
            '1 câu chốt tình hình tổng thể sắc bén (ví dụ tiến độ target, dự kiến về đích cộng đơn chờ trả).',
        },
        sections: {
          type: 'array',
          description:
            'Đúng 4 mục ngắn gọn theo thứ tự: (1) Tiến độ doanh thu & dự kiến về đích, (2) Hiệu suất đội ngũ nhân sự, (3) Sản phẩm, tồn kho & KPI hoạt động, (4) Trọng tâm hành động thời gian tới.',
          items: {
            type: 'object',
            properties: {
              title: {
                type: 'string',
                description:
                  'Tên mục ngắn gọn (không cần đánh số I, II, III ở đầu vì hệ thống tự đánh số).',
              },
              bullets: {
                type: 'array',
                items: { type: 'string' },
                description:
                  '2 đến 4 gạch đầu dòng súc tích (mỗi gạch đầu dòng chỉ 1 ý rõ ràng kèm con số cụ thể, KHÔNG gộp nhiều ý vào 1 đoạn dài).',
              },
            },
            required: ['title', 'bullets'],
          },
        },
        closing: {
          type: 'string',
          description: 'Câu chốt cam kết ngắn gọn (1 câu) của Cửa hàng trưởng gửi Sếp.',
        },
      },
      required: ['greeting', 'headline', 'sections', 'closing'],
    },
  },
  required: [
    'executiveSummary',
    'overallRating',
    'overallVerdictLabel',
    'highlights',
    'risksAndGaps',
    'staffEvaluation',
    'productAndInventoryInsights',
    'kpiEvaluation',
    'actionPlan',
    'bossBrief',
  ],
} as const;

const SYSTEM_INSTRUCTION = `Bạn là Giám đốc phân tích kinh doanh bán lẻ trang sức, hỗ trợ Cửa hàng trưởng Huy Thành Jewelry (HT23) tổng hợp Báo cáo tổng hợp tháng để trình bày trực tiếp với Ban Giám Đốc / Sếp.

NGUYÊN TẮC BẮT BUỘC:
1. Chỉ sử dụng số liệu có thật trong JSON dữ liệu được cung cấp. TUYỆT ĐỐI KHÔNG tự bịa số liệu, không bịa tên nhân viên, không suy diễn số tiền không tồn tại.
2. Khi trích dẫn số tiền VNĐ, viết gọn dễ đọc (ví dụ: 1,45 tỷ hoặc 285,4 triệu) kèm % chính xác từ dữ liệu.
3. PHONG CÁCH TRỰC QUAN, CỰC KỲ SÚC TÍCH:
   - Mọi gạch đầu dòng chỉ tối đa 1 câu rõ ý, dễ quét bằng mắt trong 3 giây (ưu tiên cấu trúc "Nhãn ngắn: số liệu + nhận định").
   - TUYỆT ĐỐI KHÔNG viết đoạn văn dài lê thê, không gộp nhiều ý vào chung 1 gạch đầu dòng.
   - KHÔNG dùng ký tự markdown như **, ###, \`\`\`.
4. Nếu một mục dữ liệu chưa được tải lên (ví dụ chưa có dữ liệu bán chạy hoặc tồn kho bán chậm), ghi 1 dòng ngắn là chưa cập nhật file mục đó thay vì suy đoán.
5. Trong "bossBrief", mỗi section phải có tiêu đề ngắn gọn (không tự đánh số I/II/III vì giao diện sẽ tự đánh số) và 2–4 bullets ngắn gọn, mỗi bullet 1 ý riêng biệt để xuống dòng rành mạch khi gửi Zalo/Email hoặc chiếu họp với Sếp.`;

let cachedClient: GoogleGenAI | null = null;
let cachedApiKey = '';

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return null;
  if (!cachedClient || cachedApiKey !== apiKey) {
    cachedClient = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
    cachedApiKey = apiKey;
  }
  return cachedClient;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function extractStatusCode(err: unknown): number {
  const obj = err as { status?: unknown; statusCode?: unknown; code?: unknown } | null;
  const candidate = Number(obj?.status ?? obj?.statusCode ?? obj?.code);
  return Number.isFinite(candidate) && candidate >= 100 && candidate < 600 ? candidate : 0;
}

function isTransientError(err: unknown): boolean {
  const status = extractStatusCode(err);
  if (status === 500 || status === 502 || status === 503 || status === 504) return true;
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    msg.includes('timeout') ||
    msg.includes('econnreset') ||
    msg.includes('network') ||
    msg.includes('unavailable')
  );
}

function cleanLineText(val: unknown): string {
  if (typeof val !== 'string') return '';
  return val
    .replace(/\\n/g, ' ')
    .replace(/\r?\n+/g, ' ')
    .replace(/\*\*/g, '')
    .replace(/^#{1,6}\s*/g, '')
    .replace(/^[-•*]\s+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripLeadingSectionNumeral(title: string): string {
  return title.replace(/^(?:[IVX]+|\d+)[.)\-:\s]+/i, '').trim();
}

const ROMAN_NUMERALS = ['I', 'II', 'III', 'IV', 'V', 'VI'];

function buildFormattedBossScript(
  brief: SummaryAiBossBrief,
  monthLabel: string,
  verdictLabel: string
): string {
  const blocks: string[] = [];

  blocks.push(`BÁO CÁO KẾT QUẢ KINH DOANH — HT23 (${monthLabel.toUpperCase()})`);
  if (verdictLabel) {
    blocks.push(`Trạng thái chung: ${verdictLabel}`);
  }

  if (brief.greeting) {
    blocks.push('');
    blocks.push(brief.greeting);
  }

  if (brief.headline) {
    blocks.push('');
    blocks.push(`Tóm tắt nhanh: ${brief.headline}`);
  }

  brief.sections.forEach((sec, idx) => {
    const roman = ROMAN_NUMERALS[idx] || String(idx + 1);
    const cleanTitle = stripLeadingSectionNumeral(sec.title).toUpperCase();
    blocks.push('');
    blocks.push(`${roman}. ${cleanTitle}`);
    sec.bullets.forEach((b) => {
      blocks.push(`- ${b}`);
    });
  });

  if (brief.closing) {
    blocks.push('');
    blocks.push(brief.closing);
  }

  return blocks.join('\n');
}

function buildFallbackBossBrief(
  monthLabel: string,
  executiveSummary: string,
  highlights: string[],
  risksAndGaps: string[],
  staffEvaluation: SummaryAiStaffEvaluation[],
  productAndInventoryInsights: string[],
  kpiEvaluation: string[],
  actionPlan: SummaryAiActionItem[]
): SummaryAiBossBrief {
  const sections: SummaryAiBossBriefSection[] = [];
  if (highlights.length > 0) {
    sections.push({ title: 'Điểm sáng doanh thu & tiến độ', bullets: highlights });
  }
  if (staffEvaluation.length > 0) {
    sections.push({
      title: 'Hiệu suất đội ngũ nhân sự',
      bullets: staffEvaluation.map((s) => `${s.name}: ${s.summary}`),
    });
  }
  const opsBullets = [...productAndInventoryInsights, ...kpiEvaluation].slice(0, 4);
  if (opsBullets.length > 0) {
    sections.push({ title: 'Sản phẩm, tồn kho & KPI hoạt động', bullets: opsBullets });
  }
  const nextBullets = [
    ...risksAndGaps.slice(0, 2),
    ...actionPlan.slice(0, 3).map((a) => `${a.action} (Kỳ vọng: ${a.expectedImpact})`),
  ];
  if (nextBullets.length > 0) {
    sections.push({ title: 'Vấn đề cần xử lý & kế hoạch hành động', bullets: nextBullets });
  }

  return {
    greeting: `Em xin gửi Anh/Chị báo cáo tổng hợp tình hình kinh doanh cửa hàng HT23 — ${monthLabel}:`,
    headline: executiveSummary,
    sections,
    closing:
      'Cửa hàng sẽ bám sát tiến độ hằng ngày theo các đầu mục trên và cập nhật kịp thời đến Anh/Chị.',
  };
}

function sanitizeAnalysisPayload(
  raw: Record<string, unknown>,
  monthLabel: string
): SummaryAiAnalysisResult {
  const asString = (val: unknown, fallback = ''): string => {
    const cleaned = cleanLineText(val);
    return cleaned || fallback;
  };

  const asStringArray = (val: unknown): string[] =>
    Array.isArray(val)
      ? val
          .map((item) => cleanLineText(item))
          .filter(Boolean)
          .slice(0, 8)
      : [];

  const rawRating = asString(raw.overallRating, 'good');
  const overallRating: SummaryAiAnalysisResult['overallRating'] =
    rawRating === 'excellent' ||
    rawRating === 'good' ||
    rawRating === 'warning' ||
    rawRating === 'critical'
      ? rawRating
      : 'good';

  const staffEvaluation: SummaryAiStaffEvaluation[] = Array.isArray(raw.staffEvaluation)
    ? raw.staffEvaluation
        .map((item) => {
          if (!item || typeof item !== 'object') return null;
          const obj = item as Record<string, unknown>;
          const name = asString(obj.name);
          const summary = asString(obj.summary);
          if (!name || !summary) return null;
          const st = asString(obj.status, 'on_track');
          const status: SummaryAiStaffEvaluation['status'] =
            st === 'top' || st === 'on_track' || st === 'needs_support' ? st : 'on_track';
          return { name, status, summary };
        })
        .filter((x): x is SummaryAiStaffEvaluation => x !== null)
        .slice(0, 20)
    : [];

  const actionPlan: SummaryAiActionItem[] = Array.isArray(raw.actionPlan)
    ? raw.actionPlan
        .map((item) => {
          if (!item || typeof item !== 'object') return null;
          const obj = item as Record<string, unknown>;
          const action = asString(obj.action);
          if (!action) return null;
          const pr = asString(obj.priority, 'medium');
          const priority: SummaryAiActionItem['priority'] = pr === 'high' ? 'high' : 'medium';
          const expectedImpact = asString(
            obj.expectedImpact,
            'Cải thiện tiến độ hoàn thành mục tiêu.'
          );
          return { priority, action, expectedImpact };
        })
        .filter((x): x is SummaryAiActionItem => x !== null)
        .slice(0, 8)
    : [];

  const executiveSummary = asString(
    raw.executiveSummary,
    'Đã hoàn tất tổng hợp dữ liệu báo cáo tháng hiện tại.'
  );
  const overallVerdictLabel = asString(raw.overallVerdictLabel, 'Tổng quan báo cáo tháng');
  const highlights = asStringArray(raw.highlights);
  const risksAndGaps = asStringArray(raw.risksAndGaps);
  const productAndInventoryInsights = asStringArray(raw.productAndInventoryInsights);
  const kpiEvaluation = asStringArray(raw.kpiEvaluation);

  let bossBrief: SummaryAiBossBrief | null = null;
  if (raw.bossBrief && typeof raw.bossBrief === 'object') {
    const bb = raw.bossBrief as Record<string, unknown>;
    const rawSections = Array.isArray(bb.sections) ? bb.sections : [];
    const sections: SummaryAiBossBriefSection[] = rawSections
      .map((sec) => {
        if (!sec || typeof sec !== 'object') return null;
        const sObj = sec as Record<string, unknown>;
        const title = stripLeadingSectionNumeral(asString(sObj.title));
        const bullets = asStringArray(sObj.bullets);
        if (!title || bullets.length === 0) return null;
        return { title, bullets };
      })
      .filter((x): x is SummaryAiBossBriefSection => x !== null)
      .slice(0, 6);

    if (sections.length > 0) {
      bossBrief = {
        greeting: asString(
          bb.greeting,
          `Em xin gửi Anh/Chị báo cáo tổng hợp tình hình kinh doanh HT23 — ${monthLabel}:`
        ),
        headline: asString(bb.headline, executiveSummary),
        sections,
        closing: asString(
          bb.closing,
          'Cửa hàng sẽ bám sát tiến độ từng ngày và cập nhật kịp thời đến Anh/Chị.'
        ),
      };
    }
  }

  if (!bossBrief) {
    bossBrief = buildFallbackBossBrief(
      monthLabel,
      executiveSummary,
      highlights,
      risksAndGaps,
      staffEvaluation,
      productAndInventoryInsights,
      kpiEvaluation,
      actionPlan
    );
  }

  const bossPresentationScript = buildFormattedBossScript(
    bossBrief,
    monthLabel,
    overallVerdictLabel
  );

  return {
    executiveSummary,
    overallRating,
    overallVerdictLabel,
    highlights,
    risksAndGaps,
    staffEvaluation,
    productAndInventoryInsights,
    kpiEvaluation,
    actionPlan,
    bossBrief,
    bossPresentationScript,
    generatedAt: new Date().toISOString(),
  };
}

export async function analyzeSummaryReportWithGemini(
  snapshot: Record<string, unknown>
): Promise<{ status: number; data?: SummaryAiAnalysisResult; error?: string }> {
  const ai = getGeminiClient();
  if (!ai) {
    return {
      status: 503,
      error:
        'Chưa cấu hình khóa Gemini API trên máy chủ. Vui lòng thêm biến môi trường GEMINI_API_KEY (trên AI Studio: Settings > Secrets, hoặc trên Vercel: Project Settings > Environment Variables).',
    };
  }

  const serializedSnapshot = JSON.stringify(snapshot);
  if (serializedSnapshot.length > 90_000) {
    return {
      status: 400,
      error: 'Dữ liệu báo cáo gửi lên quá lớn, vui lòng thử lại.',
    };
  }

  const periodObj =
    snapshot.period && typeof snapshot.period === 'object'
      ? (snapshot.period as Record<string, unknown>)
      : {};
  const monthLabel =
    typeof periodObj.monthLabel === 'string' && periodObj.monthLabel.trim()
      ? periodObj.monthLabel.trim()
      : 'Tháng hiện tại';

  const userPrompt = `Hãy phân tích súc tích, trực quan dữ liệu Báo cáo tổng hợp cửa hàng HT23 (${monthLabel}) dưới đây để Cửa hàng trưởng trình bày ngay với Sếp. Mọi gạch đầu dòng phải ngắn gọn, rõ ý, có số liệu thật:\n\n${serializedSnapshot}`;

  let lastError: unknown = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        system_instruction: SYSTEM_INSTRUCTION,
        input: userPrompt,
        store: false,
        generation_config: {
          thinking_level: 'minimal',
        },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: ANALYSIS_RESPONSE_SCHEMA as unknown as Record<string, unknown>,
        },
      });

      const rawText = (interaction.output_text || '').trim();
      if (!rawText) {
        throw new Error('Phản hồi từ AI trống.');
      }

      const cleanedJson = rawText
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim();

      const parsed = JSON.parse(cleanedJson) as Record<string, unknown>;
      return {
        status: 200,
        data: sanitizeAnalysisPayload(parsed, monthLabel),
      };
    } catch (err) {
      lastError = err;
      if (attempt < 2 && isTransientError(err)) {
        await sleep(600 * Math.pow(2, attempt));
        continue;
      }
      break;
    }
  }

  const statusCode = extractStatusCode(lastError);
  const rawMessage = lastError instanceof Error ? lastError.message : String(lastError);
  const lower = rawMessage.toLowerCase();

  if (
    statusCode === 403 ||
    lower.includes('permission_denied') ||
    lower.includes('api_key_invalid') ||
    lower.includes('api key not valid')
  ) {
    return {
      status: 502,
      error:
        'Khóa Gemini API không hợp lệ hoặc chưa có quyền truy cập. Vui lòng kiểm tra lại GEMINI_API_KEY trong mục Settings > Secrets.',
    };
  }

  if (statusCode === 429 || lower.includes('resource_exhausted') || lower.includes('quota')) {
    return {
      status: 429,
      error:
        'Hệ thống AI đang tạm hết hạn mức (quota). Vui lòng đợi một lát rồi thử lại hoặc kiểm tra API key trong Settings > Secrets.',
    };
  }

  console.error('[AI Summary Analysis] Error:', rawMessage);
  return {
    status: 502,
    error: 'Không thể hoàn tất phân tích AI lúc này. Vui lòng thử lại sau giây lát.',
  };
}

export default async function handler(req: ServerlessRequest, res: ServerlessResponse) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    res.status(405).json({ error: 'Method not allowed.' });
    return;
  }

  try {
    let parsedBody: unknown = req.body;
    if (typeof parsedBody === 'string') {
      try {
        parsedBody = JSON.parse(parsedBody);
      } catch {
        parsedBody = null;
      }
    }

    const body =
      parsedBody && typeof parsedBody === 'object'
        ? (parsedBody as Record<string, unknown>)
        : null;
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
  } catch (err) {
    console.error('[AI Summary Serverless Handler] Unexpected error:', err);
    res.status(500).json({
      error: 'Máy chủ gặp lỗi khi xử lý phân tích AI. Vui lòng thử lại sau giây lát.',
    });
  }
}
