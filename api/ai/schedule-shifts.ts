import { GoogleGenAI } from '@google/genai';

export const maxDuration = 60;

type ValidShiftCode = 'S' | 'C' | 'OFF' | 'FULL' | 'P';
type RawShiftCode = '' | ValidShiftCode | 'HC2';

interface ScheduleDayInput {
  key: string;
  iso: string;
  weekdayLabel: string;
  isWeekend: boolean;
}

interface ScheduleStaffInput {
  id: string;
  name: string;
  code: string;
}

export interface AiScheduleRequestPayload {
  year: number;
  month: number;
  weekLabel: string;
  days: ScheduleDayInput[];
  staff: ScheduleStaffInput[];
  registrations: Record<string, RawShiftCode>;
  currentShifts: Record<string, RawShiftCode>;
  customConditions: string;
  keepExistingShifts?: boolean;
}

export interface AiScheduleResult {
  shifts: Record<string, ValidShiftCode>;
  summary: string;
  warnings: string[];
  generatedAt: string;
}

interface ServerlessRequest {
  method?: string;
  body?: unknown;
}

interface ServerlessResponse {
  status: (code: number) => ServerlessResponse;
  json: (body: unknown) => void;
  setHeader: (name: string, value: string) => void;
}

const VALID_SHIFTS = new Set<ValidShiftCode>(['S', 'C', 'OFF', 'FULL', 'P']);

// Compact row-based schema: 1 row per staff with ordered shift array matching days[]
// Cuts output tokens by ~7x and avoids timeout on weekly constraint solving.
const SCHEDULE_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    rows: {
      type: 'array',
      description:
        'Mỗi nhân viên đúng 1 phần tử. Mảng shifts có độ dài bằng đúng số ngày và theo đúng thứ tự danh sách ngày đầu vào.',
      items: {
        type: 'object',
        properties: {
          staffId: { type: 'string' },
          shifts: {
            type: 'array',
            items: {
              type: 'string',
              enum: ['S', 'C', 'OFF', 'FULL', 'P'],
            },
          },
        },
        required: ['staffId', 'shifts'],
      },
    },
    summary: {
      type: 'string',
      description:
        'Tóm tắt ngắn gọn 1-2 câu tiếng Việt giải thích cách phân ca đã đáp ứng lịch đăng ký và điều kiện.',
    },
    warnings: {
      type: 'array',
      description:
        'Danh sách ngắn các lưu ý/xung đột nếu không thể thỏa mãn đồng thời mọi điều kiện (để mảng rỗng nếu đạt hết).',
      items: { type: 'string' },
    },
  },
  required: ['rows', 'summary', 'warnings'],
};

const SYSTEM_INSTRUCTION = `Bạn là chuyên gia xếp ca làm việc nhanh, chính xác cho cửa hàng bán lẻ trang sức HT23.

QUY ƯỚC MÃ CA (CHỈ DÙNG 5 MÃ):
- "S": Ca Sáng
- "C": Ca Chiều / Ca Tối (khi quản lý ghi "tối", "ca tối", "chiều" đều hiểu là mã "C")
- "FULL": Làm cả ngày (tính là có mặt ở CẢ ca Sáng lẫn ca Chiều/Tối)
- "OFF": Nghỉ tuần
- "P": Nghỉ phép

NGUYÊN TẮC XẾP CA (ƯU TIÊN TỪ TRÊN XUỐNG):
1. Tuân thủ tối đa điều kiện riêng của Quản lý (số người ca S/C, tối đủ 3 người, luân phiên sáng-chiều, tránh S hoặc C liên tục >= 3 ngày, v.v.).
2. Nếu keepExistingShifts = true: giữ NGUYÊN các ô đã xếp sẵn trong currentShifts, chỉ xếp các ô trống.
3. Tôn trọng lịch đăng ký (ĐK) của nhân viên: đặc biệt giữ nguyên "P" và "OFF" đã đăng ký trừ khi bắt buộc phải đổi để đáp ứng điều kiện cứng. Nếu phải đổi khác ĐK, ghi chú ngắn trong warnings.
4. Xử lý nhanh tình huống thiếu người / điều kiện mâu thuẫn:
   - Ví dụ có 6 NV mà vừa cần 3 S + 3 C mỗi ngày lại vừa cần mỗi NV nghỉ 1 ngày OFF: hãy dùng hợp lý một vài ca "FULL" hoặc giảm nhẹ ca S xuống 2 người trong ngày có người nghỉ (ưu tiên giữ đủ số người ca Tối/C theo yêu cầu) và nêu rõ 1 dòng trong warnings. Không suy nghĩ vòng lặp quá lâu.
5. Định dạng output:
   - Trả về đúng staffId cho từng nhân viên.
   - Mảng shifts của mỗi nhân viên PHẢI có số phần tử bằng đúng số ngày đầu vào, theo đúng thứ tự ngày.
   - summary và warnings viết tiếng Việt thật ngắn gọn, rõ ràng.`;

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = (
    process.env.GEMINI_API_KEY ||
    process.env.GOOGLE_API_KEY ||
    ''
  ).trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function extractStatusCode(err: unknown): number | null {
  if (!err || typeof err !== 'object') return null;
  const obj = err as Record<string, unknown>;
  for (const key of ['status', 'statusCode', 'code']) {
    const val = obj[key];
    if (typeof val === 'number' && Number.isFinite(val)) return val;
  }
  const msg = String(obj.message || '');
  const match = msg.match(/\b(400|401|403|404|429|500|502|503|504)\b/);
  return match ? Number(match[1]) : null;
}

function isTransientError(err: unknown): boolean {
  const status = extractStatusCode(err);
  if (status && [429, 500, 502, 503, 504].includes(status)) return true;
  const msg = String(err instanceof Error ? err.message : err).toLowerCase();
  return (
    msg.includes('econnreset') ||
    msg.includes('network') ||
    msg.includes('unavailable') ||
    msg.includes('overloaded')
  );
}

function normalizeShiftInput(raw: unknown): ValidShiftCode | '' {
  const s = String(raw ?? '').trim().toUpperCase();
  if (VALID_SHIFTS.has(s as ValidShiftCode)) return s as ValidShiftCode;
  return '';
}

function validateAndNormalizePayload(raw: unknown): {
  ok: true;
  payload: AiScheduleRequestPayload;
} | {
  ok: false;
  error: string;
} {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, error: 'Thiếu dữ liệu xếp ca gửi lên máy chủ.' };
  }
  const obj = raw as Record<string, unknown>;

  const year = Number(obj.year);
  const month = Number(obj.month);
  if (
    !Number.isInteger(year) ||
    year < 2020 ||
    year > 2040 ||
    !Number.isInteger(month) ||
    month < 1 ||
    month > 12
  ) {
    return { ok: false, error: 'Thông tin tháng/năm lịch làm việc không hợp lệ.' };
  }

  const weekLabel = String(obj.weekLabel ?? '').trim().slice(0, 80) || `Tháng ${month}/${year}`;

  const rawDays = Array.isArray(obj.days) ? obj.days : [];
  const days: ScheduleDayInput[] = rawDays
    .slice(0, 31)
    .map((d) => {
      const item = d && typeof d === 'object' ? (d as Record<string, unknown>) : {};
      return {
        key: String(item.key ?? '').trim().slice(0, 16),
        iso: String(item.iso ?? '').trim().slice(0, 16),
        weekdayLabel: String(item.weekdayLabel ?? '').trim().slice(0, 24),
        isWeekend: Boolean(item.isWeekend),
      };
    })
    .filter((d) => Boolean(d.key));

  if (days.length === 0) {
    return { ok: false, error: 'Không có ngày nào trong tuần được chọn để xếp ca.' };
  }

  const rawStaff = Array.isArray(obj.staff) ? obj.staff : [];
  const staff: ScheduleStaffInput[] = rawStaff
    .slice(0, 40)
    .map((s) => {
      const item = s && typeof s === 'object' ? (s as Record<string, unknown>) : {};
      return {
        id: String(item.id ?? '').trim().slice(0, 40),
        name: String(item.name ?? '').trim().slice(0, 80),
        code: String(item.code ?? '').trim().slice(0, 32),
      };
    })
    .filter((s) => Boolean(s.id) && Boolean(s.name));

  if (staff.length === 0) {
    return { ok: false, error: 'Chưa có nhân viên nào trong bảng phân ca.' };
  }

  const rawRegs =
    obj.registrations && typeof obj.registrations === 'object'
      ? (obj.registrations as Record<string, unknown>)
      : {};
  const rawCurrent =
    obj.currentShifts && typeof obj.currentShifts === 'object'
      ? (obj.currentShifts as Record<string, unknown>)
      : {};

  const registrations: Record<string, RawShiftCode> = {};
  const currentShifts: Record<string, RawShiftCode> = {};

  for (const s of staff) {
    for (const d of days) {
      const cellKey = `${s.id}__${d.key}`;
      const reg = normalizeShiftInput(rawRegs[cellKey]);
      if (reg) registrations[cellKey] = reg;
      const cur = normalizeShiftInput(rawCurrent[cellKey]);
      if (cur) currentShifts[cellKey] = cur;
    }
  }

  const customConditions = String(obj.customConditions ?? '').trim().slice(0, 3000);
  const keepExistingShifts = Boolean(obj.keepExistingShifts);

  return {
    ok: true,
    payload: {
      year,
      month,
      weekLabel,
      days,
      staff,
      registrations,
      currentShifts,
      customConditions,
      keepExistingShifts,
    },
  };
}

function buildUserPrompt(payload: AiScheduleRequestPayload): string {
  const daysHeader = payload.days
    .map((d, idx) => `${idx + 1}:${d.key}(${d.weekdayLabel}${d.isWeekend ? ',CuốiTuần' : ''})`)
    .join(' | ');

  const staffLines = payload.staff
    .map((member) => {
      const regs = payload.days.map((d) => payload.registrations[`${member.id}__${d.key}`] || '-');
      if (payload.keepExistingShifts) {
        const curs = payload.days.map(
          (d) => payload.currentShifts[`${member.id}__${d.key}`] || '-'
        );
        return `${member.id} | ${member.name} | ĐK:[${regs.join(',')}] | ĐãXếp:[${curs.join(',')}]`;
      }
      return `${member.id} | ${member.name} | ĐK:[${regs.join(',')}]`;
    })
    .join('\n');

  const conditionsBlock = payload.customConditions
    ? payload.customConditions
    : 'Xếp cân đối ca Sáng và ca Chiều/Tối mỗi ngày, tôn trọng lịch đăng ký ĐK, chia đều ca và ngày nghỉ OFF.';

  return `Xếp ca cửa hàng HT23 — ${payload.weekLabel} (Tháng ${payload.month}/${payload.year}).

NGÀY (${payload.days.length} ngày theo đúng thứ tự):
${daysHeader}

NHÂN VIÊN (${payload.staff.length} người, "-" là trống):
${staffLines}

GIỮ Ô ĐÃ XẾP SẴN: ${payload.keepExistingShifts ? 'CÓ (giữ nguyên các vị trí ĐãXếp khác "-")' : 'KHÔNG'}

ĐIỀU KIỆN BỔ SUNG CỦA QUẢN LÝ:
${conditionsBlock}

Trả về JSON theo schema với đúng ${payload.staff.length} dòng trong rows, mỗi dòng shifts gồm đúng ${payload.days.length} phần tử.`;
}

export async function generateAiWorkSchedule(
  rawPayload: unknown
): Promise<{ status: number; data?: AiScheduleResult; error?: string }> {
  const validated = validateAndNormalizePayload(rawPayload);
  if (!validated.ok) {
    return { status: 400, error: validated.error };
  }
  const payload = validated.payload;

  const ai = getGeminiClient();
  if (!ai) {
    return {
      status: 503,
      error:
        'Chưa cấu hình khóa Gemini API trên máy chủ. Vui lòng thêm biến môi trường GEMINI_API_KEY (trên AI Studio: Settings > Secrets, hoặc trên Vercel: Project Settings > Environment Variables).',
    };
  }

  const userPrompt = buildUserPrompt(payload);
  const validStaffIds = new Set(payload.staff.map((s) => s.id));

  let lastError: unknown = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        system_instruction: SYSTEM_INSTRUCTION,
        input: userPrompt,
        store: false,
        generation_config: {
          thinking_level: 'low',
        },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: SCHEDULE_RESPONSE_SCHEMA as unknown as Record<string, unknown>,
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
      const rawRows = Array.isArray(parsed.rows) ? parsed.rows : [];

      const shifts: Record<string, ValidShiftCode> = {};
      for (const row of rawRows) {
        if (!row || typeof row !== 'object') continue;
        const rec = row as Record<string, unknown>;
        const staffId = String(rec.staffId ?? '').trim();
        if (!validStaffIds.has(staffId)) continue;
        const rowShifts = Array.isArray(rec.shifts) ? rec.shifts : [];
        for (let i = 0; i < payload.days.length; i++) {
          const code = normalizeShiftInput(rowShifts[i]);
          if (code) {
            shifts[`${staffId}__${payload.days[i].key}`] = code;
          }
        }
      }

      // Deterministically enforce keepExistingShifts so existing cells are never overwritten
      if (payload.keepExistingShifts) {
        for (const s of payload.staff) {
          for (const d of payload.days) {
            const cellKey = `${s.id}__${d.key}`;
            const existing = normalizeShiftInput(payload.currentShifts[cellKey]);
            if (existing) {
              shifts[cellKey] = existing;
            }
          }
        }
      }

      if (Object.keys(shifts).length === 0) {
        throw new Error('AI không trả về ô phân ca hợp lệ nào.');
      }

      const summary =
        typeof parsed.summary === 'string' && parsed.summary.trim()
          ? parsed.summary.trim().slice(0, 600)
          : `Đã xếp lịch tự động cho ${payload.staff.length} nhân viên trong ${payload.weekLabel}.`;

      const warnings = Array.isArray(parsed.warnings)
        ? parsed.warnings
            .map((w) => String(w ?? '').trim())
            .filter(Boolean)
            .slice(0, 8)
        : [];

      return {
        status: 200,
        data: {
          shifts,
          summary,
          warnings,
          generatedAt: new Date().toISOString(),
        },
      };
    } catch (err) {
      lastError = err;
      if (attempt < 1 && isTransientError(err)) {
        await sleep(600);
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
        'Khóa Gemini API không hợp lệ hoặc chưa có quyền truy cập. Vui lòng kiểm tra lại GEMINI_API_KEY trong Settings > Secrets.',
    };
  }

  if (statusCode === 429 || lower.includes('resource_exhausted') || lower.includes('quota')) {
    return {
      status: 429,
      error: 'Hệ thống AI đang tạm hết hạn mức (quota). Vui lòng đợi một lát rồi thử lại.',
    };
  }

  console.error('[AI Work Schedule] Error:', rawMessage);
  return {
    status: 502,
    error: 'Không thể xếp ca bằng AI lúc này. Vui lòng thử lại sau giây lát.',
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

    const outcome = await generateAiWorkSchedule(parsedBody);
    if (outcome.data) {
      res.status(200).json({ ok: true, result: outcome.data });
      return;
    }
    res.status(outcome.status || 500).json({
      error: outcome.error || 'Lỗi xếp ca bằng AI.',
    });
  } catch (err) {
    console.error('[AI Work Schedule Serverless Handler] Unexpected error:', err);
    res.status(500).json({
      error: 'Máy chủ gặp lỗi khi xếp ca bằng AI. Vui lòng thử lại sau giây lát.',
    });
  }
}
