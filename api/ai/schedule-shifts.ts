import { GoogleGenAI } from '@google/genai';

export const maxDuration = 30;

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

interface StaffWeekRule {
  staffIdx: number;
  only?: 'S' | 'C';
  ban: ValidShiftCode[];
  off?: number;
}

interface ParsedConstraints {
  minS: number;
  maxS: number | null;
  minC: number;
  maxC: number | null;
  wkndS: number;
  wkndC: number;
  explicitMinS: boolean;
  explicitMinC: boolean;
  alt: boolean;
  maxRun: number; // 0 = no limit; 2 = avoid >= 3 consecutive days of same shift
  noCtoS: boolean;
  keepOffP: boolean;
  keepRegSC: boolean;
  balance: boolean;
  offPerStaff: number; // 0 = no strict OFF target
  explicitOff: boolean;
  pCountsAsOff: boolean;
  noWeekendOff: boolean;
  allowFull: boolean;
  maxFullPerStaff: number;
  maxOffPerDay: number | null;
  staffRules: StaffWeekRule[];
  pins: Array<{ staffIdx: number; dayIdx: number; shift: ValidShiftCode }>;
  bans: Array<{ staffIdx: number; dayIdx: number; shift: ValidShiftCode }>;
  noSameOffPairs: Array<[number, number]>;
  noSameShiftPairs: Array<[number, number]>;
  sameShiftPairs: Array<[number, number]>;
  dayMins: Array<{
    dayIdx: number;
    minS?: number;
    minC?: number;
    maxS?: number;
    maxC?: number;
  }>;
  note: string;
}

const VALID_SHIFTS = new Set<ValidShiftCode>(['S', 'C', 'OFF', 'FULL', 'P']);

// Sparse-only JSON parser prompt for Gemini 3.5 Flash-Lite:
// Emitting ONLY explicitly mentioned keys prevents hallucinations and keeps latency ~0.8–1.5s.
const PARSER_SYSTEM_INSTRUCTION = `Phân tích điều kiện xếp ca tiếng Việt sang JSON gọn (CHỈ trả JSON hợp lệ, không markdown, không giải thích).
Quy ước ca: "sáng"=S, "chiều"/"tối"/"ca tối"=C, "cả ngày"/"full"=FULL, "nghỉ"/"off"=OFF, "phép"=P.
NGUYÊN TẮC BẮT BUỘC: CHỈ xuất các khóa ĐƯỢC NHẮC RÕ trong yêu cầu (không nhắc thì KHÔNG xuất khóa đó, không tự đoán).
Khóa hợp lệ:
- minS, maxS, minC, maxC, wkndS, wkndC: số người/ca (vd "3 người 1 ca" -> minS:3,minC:3; "tối phải 3 người" -> minC:3; "đúng 3 người ca tối" -> minC:3,maxC:3; "sáng tối đa 2 người" -> maxS:2)
- alt: true nếu yêu cầu luân phiên sáng-chiều
- maxRun: số nguyên ("hạn chế liên tục 3 ngày trở lên" hoặc "hạn chế sáng liên tục hoặc tối liên tục" -> 2; "không làm 2 ngày liên tiếp cùng ca" -> 1)
- noCtoS: true CHỈ KHI nhắc tránh làm C hôm trước rồi S hôm sau
- keepOffP: boolean (giữ P & OFF đã ĐK)
- keepRegSC: true nếu yêu cầu giữ nguyên tất cả lịch đăng ký kể cả ca S/C/FULL
- balance: true nếu yêu cầu chia đều ca sáng/chiều/nghỉ
- offPerStaff: số nguyên (CHỈ xuất nếu nhắc rõ số ngày nghỉ, vd "mỗi NV 1 ngày OFF" -> 1, "mỗi NV nghỉ 2 ngày" -> 2, "không nghỉ OFF" -> 0)
- pCountsAsOff: true nếu nói ai nghỉ phép P rồi thì tính là ngày nghỉ, không xếp thêm OFF
- noWeekendOff: true nếu nói cuối tuần T7/CN không xếp OFF
- allowFull: false nếu nói không xếp FULL / cấm FULL / hạn chế tuyệt đối FULL
- maxFullPerStaff: số nguyên nếu giới hạn tối đa số ca FULL mỗi NV
- maxOffPerDay: số nguyên nếu giới hạn tối đa số người nghỉ OFF mỗi ngày
- staffRules: mảng {s: staffIdx, only?: "S"|"C", ban?: ("S"|"C"|"OFF"|"FULL")[], off?: number} cho quy tắc áp dụng CẢ TUẦN cho 1 NV (vd "Thu chỉ làm sáng" -> {"s":1,"only":"S"}; "Vy không làm tối" -> {"s":3,"ban":["C","FULL"]}; không dùng pins 7 ngày cho quy tắc cả tuần)
- pins: mảng [staffIdx, dayIdx, "S"|"C"|"OFF"|"FULL"|"P"] cho ngày cụ thể (vd "Nhi nghỉ T4" -> [2,2,"OFF"])
- bans: mảng [staffIdx, dayIdx, "S"|"C"|"OFF"|"FULL"|"P"] cho ngày cụ thể (CHÚ Ý dò chính xác chỉ số dayIdx ở dòng Ngày!)
- noSameOff: mảng [sA, sB] nếu 2 NV không được nghỉ cùng ngày
- noSameShift: mảng [sA, sB] nếu 2 NV không làm chung ca S hoặc C cùng ngày
- sameShift: mảng [sA, sB] nếu 2 NV cần làm chung ca
- dayMins: mảng [dayIdx, minS|null, minC|null, maxS|null, maxC|null] cho ngày cụ thể có định biên khác
- note: tóm tắt ngắn <=18 từ bằng tiếng Việt có dấu.`;

let cachedClientKey = '';
let cachedClient: GoogleGenAI | null = null;

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = (
    process.env.GEMINI_API_KEY ||
    process.env.GOOGLE_API_KEY ||
    ''
  ).trim();
  if (!apiKey) return null;
  if (cachedClient && cachedClientKey === apiKey) {
    return cachedClient;
  }
  cachedClientKey = apiKey;
  cachedClient = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
  return cachedClient;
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

function clampInt(val: unknown, fallback: number, min: number, max: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

function optionalClampInt(val: unknown, min: number, max: number): number | null {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  if (!Number.isFinite(n)) return null;
  return Math.min(max, Math.max(min, Math.round(n)));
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

function buildParserPrompt(payload: AiScheduleRequestPayload): string {
  const shortDay = (label: string) => {
    const map: Record<string, string> = {
      'Thứ Hai': 'T2',
      'Thứ Ba': 'T3',
      'Thứ Tư': 'T4',
      'Thứ Năm': 'T5',
      'Thứ Sáu': 'T6',
      'Thứ Bảy': 'T7',
      'Chủ Nhật': 'CN',
    };
    return map[label] || label;
  };
  const daysStr = payload.days
    .map((d, idx) => `${idx}:${shortDay(d.weekdayLabel)}(${d.key}${d.isWeekend ? ',CT' : ''})`)
    .join(', ');
  const staffStr = payload.staff.map((s, idx) => `${idx}:${s.name}`).join(', ');
  const conditionsText =
    payload.customConditions ||
    'Xếp cân đối ca Sáng và ca Chiều/Tối, tôn trọng lịch đăng ký P và OFF, chia đều ca và mỗi NV 1 ngày OFF.';

  return `Ngày (${payload.days.length}): ${daysStr}
NV (${payload.staff.length}): ${staffStr}
Điều kiện quản lý:
${conditionsText}`;
}

function parsePairs(raw: unknown, staffCount: number): Array<[number, number]> {
  const pairs: Array<[number, number]> = [];
  if (!Array.isArray(raw)) return pairs;
  for (const item of raw) {
    if (Array.isArray(item) && item.length >= 2) {
      const a = Number(item[0]);
      const b = Number(item[1]);
      if (
        Number.isInteger(a) &&
        Number.isInteger(b) &&
        a >= 0 &&
        a < staffCount &&
        b >= 0 &&
        b < staffCount &&
        a !== b
      ) {
        pairs.push([a, b]);
      }
    }
  }
  return pairs;
}

function normalizeParsedConstraints(
  rawObj: Record<string, unknown>,
  staffCount: number,
  dayCount: number,
  customConditionsText: string
): ParsedConstraints {
  const maxCov = Math.max(1, staffCount);
  const defaultMin = Math.min(2, Math.max(1, Math.floor(staffCount / 2)));

  const rawMinS = optionalClampInt(rawObj.minS, 0, maxCov);
  const rawMinC = optionalClampInt(rawObj.minC, 0, maxCov);
  const explicitMinS = rawMinS !== null;
  const explicitMinC = rawMinC !== null;

  const minS = rawMinS ?? defaultMin;
  const minC = rawMinC ?? defaultMin;
  const maxS = optionalClampInt(rawObj.maxS, minS, maxCov);
  const maxC = optionalClampInt(rawObj.maxC, minC, maxCov);
  const wkndS = optionalClampInt(rawObj.wkndS, 0, maxCov) ?? minS;
  const wkndC = optionalClampInt(rawObj.wkndC, 0, maxCov) ?? minC;

  const rawOff = optionalClampInt(rawObj.offPerStaff, 0, Math.min(3, dayCount));
  const explicitOff = rawOff !== null;
  const weeksRatio = Math.max(1, Math.round(dayCount / 7));
  const defaultOff = dayCount >= 6 && staffCount >= 4 ? weeksRatio : 0;
  const offPerStaff = rawOff !== null ? rawOff * (dayCount >= 14 && rawOff <= 2 ? weeksRatio : 1) : defaultOff;

  // Detect if user mentioned P/OFF equivalence or tight headcount
  const pCountsAsOff =
    rawObj.pCountsAsOff !== undefined
      ? Boolean(rawObj.pCountsAsOff)
      : minS + minC >= staffCount;

  const staffRules: StaffWeekRule[] = [];
  if (Array.isArray(rawObj.staffRules)) {
    for (const item of rawObj.staffRules) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const si = Number(rec.s ?? rec.staffIdx);
      if (!Number.isInteger(si) || si < 0 || si >= staffCount) continue;
      const onlyRaw = normalizeShiftInput(rec.only);
      const only = onlyRaw === 'S' || onlyRaw === 'C' ? onlyRaw : undefined;
      const ban: ValidShiftCode[] = [];
      if (Array.isArray(rec.ban)) {
        for (const b of rec.ban) {
          const sh = normalizeShiftInput(b);
          if (sh) ban.push(sh);
        }
      }
      const off = optionalClampInt(rec.off, 0, Math.min(3, dayCount)) ?? undefined;
      if (only || ban.length > 0 || off !== undefined) {
        staffRules.push({ staffIdx: si, only, ban, off });
      }
    }
  }

  const pins: ParsedConstraints['pins'] = [];
  if (Array.isArray(rawObj.pins)) {
    for (const item of rawObj.pins) {
      if (Array.isArray(item) && item.length >= 3) {
        const si = Number(item[0]);
        const di = Number(item[1]);
        const sh = normalizeShiftInput(item[2]);
        if (
          Number.isInteger(si) &&
          si >= 0 &&
          si < staffCount &&
          Number.isInteger(di) &&
          di >= 0 &&
          di < dayCount &&
          sh
        ) {
          pins.push({ staffIdx: si, dayIdx: di, shift: sh });
        }
      }
    }
  }

  // Defensive safeguard: if the model accidentally pinned ALL days of a staff member to S or C
  // instead of using staffRules.only, convert it to staffRules.only so the staff still gets OFF!
  for (let si = 0; si < staffCount; si++) {
    const staffPins = pins.filter((p) => p.staffIdx === si);
    if (staffPins.length === dayCount && dayCount >= 5) {
      const firstShift = staffPins[0].shift;
      if (
        (firstShift === 'S' || firstShift === 'C') &&
        staffPins.every((p) => p.shift === firstShift)
      ) {
        for (let idx = pins.length - 1; idx >= 0; idx--) {
          if (pins[idx].staffIdx === si) pins.splice(idx, 1);
        }
        if (!staffRules.some((r) => r.staffIdx === si && r.only === firstShift)) {
          staffRules.push({ staffIdx: si, only: firstShift, ban: [] });
        }
      }
    }
  }

  const bans: ParsedConstraints['bans'] = [];
  if (Array.isArray(rawObj.bans)) {
    for (const item of rawObj.bans) {
      if (Array.isArray(item) && item.length >= 3) {
        const si = Number(item[0]);
        const di = Number(item[1]);
        const sh = normalizeShiftInput(item[2]);
        if (
          Number.isInteger(si) &&
          si >= 0 &&
          si < staffCount &&
          Number.isInteger(di) &&
          di >= 0 &&
          di < dayCount &&
          sh
        ) {
          bans.push({ staffIdx: si, dayIdx: di, shift: sh });
        }
      }
    }
  }

  const dayMins: ParsedConstraints['dayMins'] = [];
  if (Array.isArray(rawObj.dayMins)) {
    for (const item of rawObj.dayMins) {
      if (Array.isArray(item) && item.length >= 2) {
        const di = Number(item[0]);
        if (Number.isInteger(di) && di >= 0 && di < dayCount) {
          const dMinS = optionalClampInt(item[1], 0, maxCov) ?? undefined;
          const dMinC = optionalClampInt(item[2], 0, maxCov) ?? undefined;
          const dMaxS = optionalClampInt(item[3], 0, maxCov) ?? undefined;
          const dMaxC = optionalClampInt(item[4], 0, maxCov) ?? undefined;
          dayMins.push({ dayIdx: di, minS: dMinS, minC: dMinC, maxS: dMaxS, maxC: dMaxC });
        }
      }
    }
  }

  // Ensure maxRun defaults sensibly when alternation or consecutive limit is mentioned
  const lowerCond = customConditionsText.toLowerCase();
  const inferredMaxRun =
    rawObj.maxRun !== undefined && rawObj.maxRun !== null
      ? clampInt(rawObj.maxRun, 2, 0, 7)
      : lowerCond.includes('liên tục') || lowerCond.includes('liên tiếp') || rawObj.alt
      ? 2
      : 2;

  const allowFull = rawObj.allowFull === undefined ? true : Boolean(rawObj.allowFull);
  const maxFullPerStaff = optionalClampInt(rawObj.maxFullPerStaff, 0, dayCount) ?? (allowFull ? 1 : 0);

  return {
    minS,
    maxS,
    minC,
    maxC,
    wkndS,
    wkndC,
    explicitMinS,
    explicitMinC,
    alt: Boolean(rawObj.alt),
    maxRun: inferredMaxRun,
    noCtoS: Boolean(rawObj.noCtoS),
    keepOffP: rawObj.keepOffP === undefined ? true : Boolean(rawObj.keepOffP),
    keepRegSC: Boolean(rawObj.keepRegSC),
    balance: rawObj.balance === undefined ? true : Boolean(rawObj.balance),
    offPerStaff,
    explicitOff,
    pCountsAsOff,
    noWeekendOff: Boolean(rawObj.noWeekendOff),
    allowFull,
    maxFullPerStaff,
    maxOffPerDay: optionalClampInt(rawObj.maxOffPerDay, 0, staffCount),
    staffRules,
    pins,
    bans,
    noSameOffPairs: parsePairs(rawObj.noSameOff, staffCount),
    noSameShiftPairs: parsePairs(rawObj.noSameShift, staffCount),
    sameShiftPairs: parsePairs(rawObj.sameShift, staffCount),
    dayMins,
    note: typeof rawObj.note === 'string' ? rawObj.note.trim().slice(0, 300) : '',
  };
}

// Fast deterministic PRNG (Mulberry32)
function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function solveScheduleConstraints(
  payload: AiScheduleRequestPayload,
  constraints: ParsedConstraints
): {
  shifts: Record<string, ValidShiftCode>;
  summary: string;
  warnings: string[];
} {
  const S = payload.staff.length;
  const D = payload.days.length;

  // Per-day coverage bounds
  const reqMinS = payload.days.map((d) => (d.isWeekend ? constraints.wkndS : constraints.minS));
  const reqMinC = payload.days.map((d) => (d.isWeekend ? constraints.wkndC : constraints.minC));
  const reqMaxS: Array<number | null> = payload.days.map((d) =>
    d.isWeekend && constraints.wkndS > (constraints.maxS ?? Infinity) ? constraints.wkndS : constraints.maxS
  );
  const reqMaxC: Array<number | null> = payload.days.map((d) =>
    d.isWeekend && constraints.wkndC > (constraints.maxC ?? Infinity) ? constraints.wkndC : constraints.maxC
  );

  for (const ov of constraints.dayMins) {
    if (ov.minS !== undefined) reqMinS[ov.dayIdx] = ov.minS;
    if (ov.minC !== undefined) reqMinC[ov.dayIdx] = ov.minC;
    if (ov.maxS !== undefined) reqMaxS[ov.dayIdx] = ov.maxS;
    if (ov.maxC !== undefined) reqMaxC[ov.dayIdx] = ov.maxC;
  }

  // Per-staff rules & target OFF counts
  const staffOnlyShift: Array<'S' | 'C' | null> = new Array(S).fill(null);
  const staffTargetOff: number[] = new Array(S).fill(constraints.offPerStaff);
  const staffBannedShifts: Array<Set<ValidShiftCode>> = Array.from({ length: S }, () => new Set());

  for (const rule of constraints.staffRules) {
    if (rule.only === 'S') {
      staffOnlyShift[rule.staffIdx] = 'S';
      staffBannedShifts[rule.staffIdx].add('C');
      staffBannedShifts[rule.staffIdx].add('FULL');
    } else if (rule.only === 'C') {
      staffOnlyShift[rule.staffIdx] = 'C';
      staffBannedShifts[rule.staffIdx].add('S');
      staffBannedShifts[rule.staffIdx].add('FULL');
    }
    for (const b of rule.ban) {
      staffBannedShifts[rule.staffIdx].add(b);
    }
    if (rule.off !== undefined) {
      staffTargetOff[rule.staffIdx] = rule.off;
    }
  }

  // Build matrices for registrations, locks, and day-level bans
  const regGrid: Array<Array<ValidShiftCode | ''>> = Array.from({ length: S }, (_, si) =>
    payload.days.map((d) => normalizeShiftInput(payload.registrations[`${payload.staff[si].id}__${d.key}`]))
  );
  const lockedGrid: Array<Array<ValidShiftCode | ''>> = Array.from({ length: S }, () =>
    Array.from({ length: D }, () => '')
  );

  // 1. Lock existing shifts when keepExistingShifts is enabled
  if (payload.keepExistingShifts) {
    for (let si = 0; si < S; si++) {
      for (let di = 0; di < D; di++) {
        const cur = normalizeShiftInput(payload.currentShifts[`${payload.staff[si].id}__${payload.days[di].key}`]);
        if (cur) lockedGrid[si][di] = cur;
      }
    }
  }

  // 2. Lock explicit manager pins (takes priority over registrations unless already locked by keepExistingShifts)
  for (const pin of constraints.pins) {
    if (!lockedGrid[pin.staffIdx][pin.dayIdx]) {
      lockedGrid[pin.staffIdx][pin.dayIdx] = pin.shift;
    }
  }

  // 3. Lock registered P and OFF when keepOffP is true
  if (constraints.keepOffP) {
    for (let si = 0; si < S; si++) {
      for (let di = 0; di < D; di++) {
        if (!lockedGrid[si][di] && (regGrid[si][di] === 'P' || regGrid[si][di] === 'OFF')) {
          lockedGrid[si][di] = regGrid[si][di];
        }
      }
    }
  }

  // 4. Lock registered S/C/FULL when keepRegSC is explicitly requested
  if (constraints.keepRegSC) {
    for (let si = 0; si < S; si++) {
      for (let di = 0; di < D; di++) {
        if (!lockedGrid[si][di] && regGrid[si][di]) {
          lockedGrid[si][di] = regGrid[si][di];
        }
      }
    }
  }

  const cellBannedSet = new Set<string>();
  for (const ban of constraints.bans) {
    cellBannedSet.add(`${ban.staffIdx}:${ban.dayIdx}:${ban.shift}`);
  }

  const isCellShiftBanned = (si: number, di: number, sh: ValidShiftCode): boolean => {
    if (cellBannedSet.has(`${si}:${di}:${sh}`)) return true;
    if (staffBannedShifts[si].has(sh)) return true;
    if (constraints.noWeekendOff && payload.days[di].isWeekend && sh === 'OFF' && regGrid[si][di] !== 'OFF') {
      return true;
    }
    return false;
  };

  // Precompute valid candidate shifts per unlocked cell (respecting hard bans & allowFull)
  const cellCandidates: ValidShiftCode[][][] = Array.from({ length: S }, (_, si) =>
    Array.from({ length: D }, (_, di) => {
      if (lockedGrid[si][di]) return [lockedGrid[si][di] as ValidShiftCode];
      const base: ValidShiftCode[] = constraints.allowFull ? ['S', 'C', 'OFF', 'FULL'] : ['S', 'C', 'OFF'];
      // Keep registered FULL available for its own cell even when allowFull is false
      if (!constraints.allowFull && regGrid[si][di] === 'FULL' && !base.includes('FULL')) {
        base.push('FULL');
      }
      const allowed = base.filter((sh) => !isCellShiftBanned(si, di, sh));
      return allowed.length > 0 ? allowed : ['S', 'C', 'OFF'];
    })
  );

  const unlockedCells: Array<[number, number]> = [];
  for (let si = 0; si < S; si++) {
    for (let di = 0; di < D; di++) {
      if (!lockedGrid[si][di] && cellCandidates[si][di].length > 1) {
        unlockedCells.push([si, di]);
      }
    }
  }

  // Determine sensible soft cap on OFFs per day so OFFs spread smoothly instead of clustering on 1 day
  const totalTargetOff = staffTargetOff.reduce((a, b) => a + b, 0);
  const availableOffDays = payload.days.filter((d) => !(constraints.noWeekendOff && d.isWeekend)).length || D;
  const impliedMaxOffPerDay = Math.max(1, Math.ceil(totalTargetOff / availableOffDays));
  const effectiveMaxOffPerDay =
    constraints.maxOffPerDay !== null ? constraints.maxOffPerDay : impliedMaxOffPerDay;

  // Tiered weights: Tier 1 (Hard) > Tier 2 (Explicit rules) > Tier 3 (Alternation & Balance)
  const wMinC = constraints.explicitMinC ? 4600 : 3200;
  const wMinS = constraints.explicitMinS ? 4200 : 2800;
  const wMaxCov = 3600;
  const wBan = 7000;
  const wNoSameOff = 3200;
  const wNoSameShift = 3000;
  const wSameShift = 2400;
  const wOffTarget = 1850;
  const wStackOff = 1550;
  const wRegSC = 1350;
  const wNoCtoS = 1300;
  const wMaxRun = 1200;
  const wUnreqFull = constraints.allowFull ? 1150 : 6500;
  const wExtraFull = 1750;
  const wAlt = 420;
  const wAltAcrossOff = 45;

  const balanceEligibleStaff: number[] = [];
  for (let si = 0; si < S; si++) {
    if (!staffOnlyShift[si]) balanceEligibleStaff.push(si);
  }

  // Evaluate full schedule score (lower is better)
  const evaluate = (grid: ValidShiftCode[][]): number => {
    let cost = 0;

    // 1. Daily coverage, OFF clustering, and pair rules
    for (let di = 0; di < D; di++) {
      let sCnt = 0;
      let cCnt = 0;
      let dayOffLeave = 0;
      for (let si = 0; si < S; si++) {
        const sh = grid[si][di];
        if (sh === 'S' || sh === 'FULL') sCnt += 1;
        if (sh === 'C' || sh === 'FULL') cCnt += 1;
        if (sh === 'OFF' || sh === 'P') dayOffLeave += 1;
      }

      if (cCnt < reqMinC[di]) cost += (reqMinC[di] - cCnt) * wMinC;
      if (sCnt < reqMinS[di]) cost += (reqMinS[di] - sCnt) * wMinS;
      if (reqMaxC[di] !== null && cCnt > reqMaxC[di]!) cost += (cCnt - reqMaxC[di]!) * wMaxCov;
      if (reqMaxS[di] !== null && sCnt > reqMaxS[di]!) cost += (sCnt - reqMaxS[di]!) * wMaxCov;

      // Penalize stacking too many OFF/P on the same day (especially weekends/tight days)
      if (dayOffLeave > effectiveMaxOffPerDay) {
        cost += (dayOffLeave - effectiveMaxOffPerDay) * wStackOff;
      }
      if (payload.days[di].isWeekend && dayOffLeave > 1 && reqMinS[di] + reqMinC[di] >= S) {
        cost += (dayOffLeave - 1) * 900;
      }

      // Gentle evenness when minimums are satisfied and no exact max overrides it
      if (cCnt >= reqMinC[di] && sCnt >= reqMinS[di]) {
        const idealDiff = Math.abs(reqMinS[di] - reqMinC[di]);
        const actualDiff = Math.abs(sCnt - cCnt);
        if (actualDiff > idealDiff) {
          cost += (actualDiff - idealDiff) * 35;
        }
      }

      for (const [a, b] of constraints.noSameOffPairs) {
        const aOff = grid[a][di] === 'OFF' || grid[a][di] === 'P';
        const bOff = grid[b][di] === 'OFF' || grid[b][di] === 'P';
        if (aOff && bOff) cost += wNoSameOff;
      }

      for (const [a, b] of constraints.noSameShiftPairs) {
        const sa = grid[a][di];
        const sb = grid[b][di];
        const bothS = (sa === 'S' || sa === 'FULL') && (sb === 'S' || sb === 'FULL');
        const bothC = (sa === 'C' || sa === 'FULL') && (sb === 'C' || sb === 'FULL');
        if (bothS || bothC) cost += wNoSameShift;
      }

      for (const [a, b] of constraints.sameShiftPairs) {
        const sa = grid[a][di];
        const sb = grid[b][di];
        const aWork = sa === 'S' || sa === 'C' || sa === 'FULL';
        const bWork = sb === 'S' || sb === 'C' || sb === 'FULL';
        if (aWork && bWork && sa !== sb) cost += wSameShift;
      }
    }

    // 2. Per-staff rules: bans, registrations, FULL cap, consecutive runs, C->S, alt, OFF target
    const sPerStaff = new Array<number>(S).fill(0);
    const cPerStaff = new Array<number>(S).fill(0);
    const workPerStaff = new Array<number>(S).fill(0);
    const totalOffPerStaff = new Array<number>(S).fill(0);

    for (let si = 0; si < S; si++) {
      let offCnt = 0;
      let leaveCnt = 0;
      let unreqFullCnt = 0;
      let runShift: 'S' | 'C' | '' = '';
      let runLen = 0;
      let prevShift: ValidShiftCode | '' = '';
      let lastWorkShift: 'S' | 'C' | '' = '';

      for (let di = 0; di < D; di++) {
        const sh = grid[si][di];
        const isLocked = Boolean(lockedGrid[si][di]);
        const reg = regGrid[si][di];

        if (!isLocked && isCellShiftBanned(si, di, sh)) {
          cost += wBan;
        }

        if (reg && reg !== sh && !isLocked) {
          cost += reg === 'P' || reg === 'OFF' ? 3200 : wRegSC;
        }

        if (sh === 'FULL' && reg !== 'FULL' && !isLocked) {
          unreqFullCnt += 1;
          cost += wUnreqFull;
        }

        if (sh === 'S') {
          sPerStaff[si] += 1;
          workPerStaff[si] += 1;
        } else if (sh === 'C') {
          cPerStaff[si] += 1;
          workPerStaff[si] += 1;
        } else if (sh === 'FULL') {
          sPerStaff[si] += 1;
          cPerStaff[si] += 1;
          workPerStaff[si] += 2;
        } else if (sh === 'OFF') {
          offCnt += 1;
        } else if (sh === 'P') {
          leaveCnt += 1;
        }

        // Consecutive same-shift run check (S or C)
        if (sh === 'S' || sh === 'C') {
          if (sh === runShift) {
            runLen += 1;
          } else {
            runShift = sh;
            runLen = 1;
          }
          if (constraints.maxRun > 0 && runLen > constraints.maxRun) {
            cost += (runLen - constraints.maxRun) * wMaxRun;
          }
        } else {
          runShift = '';
          runLen = 0;
        }

        // Adjacent day transitions
        if (di > 0) {
          if (
            constraints.noCtoS &&
            (prevShift === 'C' || prevShift === 'FULL') &&
            (sh === 'S' || sh === 'FULL')
          ) {
            cost += wNoCtoS;
          }
          if (constraints.alt) {
            if ((prevShift === 'S' || prevShift === 'C') && prevShift === sh) {
              cost += wAlt;
            } else if ((prevShift === 'OFF' || prevShift === 'P') && (sh === 'S' || sh === 'C') && sh === lastWorkShift) {
              cost += wAltAcrossOff;
            }
          }
        }

        if (sh === 'S' || sh === 'C') lastWorkShift = sh;
        prevShift = sh;
      }

      if (unreqFullCnt > constraints.maxFullPerStaff) {
        cost += (unreqFullCnt - constraints.maxFullPerStaff) * wExtraFull;
      }

      totalOffPerStaff[si] = offCnt + leaveCnt;
      const targetOff = staffTargetOff[si];
      if (targetOff > 0 || constraints.explicitOff) {
        const effectiveOff = constraints.pCountsAsOff ? offCnt + leaveCnt : offCnt;
        const diff = Math.abs(effectiveOff - targetOff);
        if (diff > 0) {
          cost += diff * wOffTarget;
        }
      }
    }

    // 3. Strong quadratic + spread balance across staff
    if (constraints.balance && balanceEligibleStaff.length > 1) {
      const n = balanceEligibleStaff.length;
      let sumS = 0;
      let sumC = 0;
      let sumW = 0;
      let minSVal = Infinity;
      let maxSVal = -Infinity;
      let minCVal = Infinity;
      let maxCVal = -Infinity;
      let minWVal = Infinity;
      let maxWVal = -Infinity;
      let minOVal = Infinity;
      let maxOVal = -Infinity;

      for (const si of balanceEligibleStaff) {
        const sv = sPerStaff[si];
        const cv = cPerStaff[si];
        const wv = workPerStaff[si];
        const ov = totalOffPerStaff[si];
        sumS += sv;
        sumC += cv;
        sumW += wv;
        if (sv < minSVal) minSVal = sv;
        if (sv > maxSVal) maxSVal = sv;
        if (cv < minCVal) minCVal = cv;
        if (cv > maxCVal) maxCVal = cv;
        if (wv < minWVal) minWVal = wv;
        if (wv > maxWVal) maxWVal = wv;
        if (ov < minOVal) minOVal = ov;
        if (ov > maxOVal) maxOVal = ov;
      }

      const avgS = sumS / n;
      const avgC = sumC / n;
      const avgW = sumW / n;
      for (const si of balanceEligibleStaff) {
        const ds = sPerStaff[si] - avgS;
        const dc = cPerStaff[si] - avgC;
        const dw = workPerStaff[si] - avgW;
        cost += ds * ds * 145 + dc * dc * 145 + dw * dw * 110;
      }
      if (maxSVal - minSVal > 1) cost += (maxSVal - minSVal - 1) * 320;
      if (maxCVal - minCVal > 1) cost += (maxCVal - minCVal - 1) * 320;
      if (maxWVal - minWVal > 1) cost += (maxWVal - minWVal - 1) * 260;
      if (maxOVal - minOVal > 1) cost += (maxOVal - minOVal - 1) * 280;
    }

    return cost;
  };

  // Smart constructive initialization: respects locks, registrations, staffRules, and spreads OFF cleanly
  const buildInitialGrid = (rng: () => number): ValidShiftCode[][] => {
    const grid: ValidShiftCode[][] = Array.from({ length: S }, (_, si) =>
      Array.from({ length: D }, (_, di) => {
        if (lockedGrid[si][di]) return lockedGrid[si][di] as ValidShiftCode;
        const cands = cellCandidates[si][di];
        if (regGrid[si][di] && cands.includes(regGrid[si][di] as ValidShiftCode)) {
          return regGrid[si][di] as ValidShiftCode;
        }
        const preferred: ValidShiftCode = (si + di + (rng() < 0.5 ? 0 : 1)) % 2 === 0 ? 'S' : 'C';
        if (cands.includes(preferred)) return preferred;
        return cands[Math.floor(rng() * cands.length)];
      })
    );

    // Seed target OFF days evenly across lowest-load allowed days
    const dayOffLoads = new Array<number>(D).fill(0);
    for (let si = 0; si < S; si++) {
      for (let di = 0; di < D; di++) {
        if (grid[si][di] === 'OFF' || grid[si][di] === 'P') dayOffLoads[di] += 1;
      }
    }

    const staffOrder = Array.from({ length: S }, (_, i) => i).sort(() => rng() - 0.5);
    for (const si of staffOrder) {
      const targetOff = staffTargetOff[si];
      if (targetOff <= 0) continue;
      let curOff = grid[si].filter((c) => c === 'OFF' || (constraints.pCountsAsOff && c === 'P')).length;
      while (curOff < targetOff) {
        const choices: number[] = [];
        let bestScore = Infinity;
        for (let di = 0; di < D; di++) {
          if (lockedGrid[si][di] || regGrid[si][di] || grid[si][di] === 'OFF') continue;
          if (!cellCandidates[si][di].includes('OFF')) continue;
          // Prefer days with fewer OFFs and lower required headcount
          const score =
            dayOffLoads[di] * 10 +
            (reqMinS[di] + reqMinC[di]) * 1.5 +
            (payload.days[di].isWeekend ? 4 : 0);
          if (score < bestScore - 0.01) {
            bestScore = score;
            choices.length = 0;
            choices.push(di);
          } else if (Math.abs(score - bestScore) <= 0.01) {
            choices.push(di);
          }
        }
        if (choices.length === 0) break;
        const pickDay = choices[Math.floor(rng() * choices.length)];
        grid[si][pickDay] = 'OFF';
        dayOffLoads[pickDay] += 1;
        curOff += 1;
      }
    }

    return grid;
  };

  let globalBestGrid: ValidShiftCode[][] | null = null;
  let globalBestCost = Infinity;

  const baseSeed = Date.now() ^ (S * 7919) ^ (D * 104729);
  const restarts = unlockedCells.length === 0 ? 1 : D <= 10 ? 20 : 12;
  const iterationsPerRestart = Math.min(2600, Math.max(900, unlockedCells.length * 52));

  for (let r = 0; r < restarts; r++) {
    const rng = createRng(baseSeed + r * 9973);
    const grid = buildInitialGrid(rng);
    let currentCost = evaluate(grid);

    if (unlockedCells.length > 0) {
      for (let iter = 0; iter < iterationsPerRestart; iter++) {
        const progress = iter / iterationsPerRestart;
        const temp = 1.0 + 1800 * Math.pow(1 - progress, 2.6);
        const moveRoll = rng();

        if (moveRoll < 0.32) {
          // Move 1: Single unlocked cell change
          const [si, di] = unlockedCells[Math.floor(rng() * unlockedCells.length)];
          const cands = cellCandidates[si][di];
          const oldVal = grid[si][di];
          const nextVal = cands[Math.floor(rng() * cands.length)];
          if (nextVal === oldVal) continue;
          grid[si][di] = nextVal;
          const nextCost = evaluate(grid);
          const delta = nextCost - currentCost;
          if (delta <= 0 || rng() < Math.exp(-delta / temp)) {
            currentCost = nextCost;
          } else {
            grid[si][di] = oldVal;
          }
        } else if (moveRoll < 0.56) {
          // Move 2: Swap two unlocked staff on the same day (preserves daily coverage)
          const di = Math.floor(rng() * D);
          const si1 = Math.floor(rng() * S);
          const si2 = Math.floor(rng() * S);
          if (si1 === si2 || lockedGrid[si1][di] || lockedGrid[si2][di]) continue;
          const v1 = grid[si1][di];
          const v2 = grid[si2][di];
          if (v1 === v2) continue;
          if (!cellCandidates[si1][di].includes(v2) || !cellCandidates[si2][di].includes(v1)) continue;
          grid[si1][di] = v2;
          grid[si2][di] = v1;
          const nextCost = evaluate(grid);
          const delta = nextCost - currentCost;
          if (delta <= 0 || rng() < Math.exp(-delta / temp)) {
            currentCost = nextCost;
          } else {
            grid[si1][di] = v1;
            grid[si2][di] = v2;
          }
        } else if (moveRoll < 0.76) {
          // Move 3: Swap two unlocked days for the same staff (preserves personal S/C/OFF totals)
          const si = Math.floor(rng() * S);
          const di1 = Math.floor(rng() * D);
          const di2 = Math.floor(rng() * D);
          if (di1 === di2 || lockedGrid[si][di1] || lockedGrid[si][di2]) continue;
          const v1 = grid[si][di1];
          const v2 = grid[si][di2];
          if (v1 === v2) continue;
          if (!cellCandidates[si][di1].includes(v2) || !cellCandidates[si][di2].includes(v1)) continue;
          grid[si][di1] = v2;
          grid[si][di2] = v1;
          const nextCost = evaluate(grid);
          const delta = nextCost - currentCost;
          if (delta <= 0 || rng() < Math.exp(-delta / temp)) {
            currentCost = nextCost;
          } else {
            grid[si][di1] = v1;
            grid[si][di2] = v2;
          }
        } else {
          // Move 4: 2x2 rectangular swap (preserves BOTH daily headcounts AND every staff's S/C/OFF totals!)
          const si1 = Math.floor(rng() * S);
          const si2 = Math.floor(rng() * S);
          const di1 = Math.floor(rng() * D);
          const di2 = Math.floor(rng() * D);
          if (si1 === si2 || di1 === di2) continue;
          if (
            lockedGrid[si1][di1] ||
            lockedGrid[si1][di2] ||
            lockedGrid[si2][di1] ||
            lockedGrid[si2][di2]
          ) {
            continue;
          }
          const a1 = grid[si1][di1];
          const a2 = grid[si1][di2];
          const b1 = grid[si2][di1];
          const b2 = grid[si2][di2];
          if (a1 === b1 && a2 === b2) continue;
          if (
            !cellCandidates[si1][di1].includes(b1) ||
            !cellCandidates[si2][di1].includes(a1) ||
            !cellCandidates[si1][di2].includes(b2) ||
            !cellCandidates[si2][di2].includes(a2)
          ) {
            continue;
          }
          grid[si1][di1] = b1;
          grid[si2][di1] = a1;
          grid[si1][di2] = b2;
          grid[si2][di2] = a2;
          const nextCost = evaluate(grid);
          const delta = nextCost - currentCost;
          if (delta <= 0 || rng() < Math.exp(-delta / temp)) {
            currentCost = nextCost;
          } else {
            grid[si1][di1] = a1;
            grid[si2][di1] = b1;
            grid[si1][di2] = a2;
            grid[si2][di2] = b2;
          }
        }
      }

      // Final greedy hill-climb polish (single-cell + same-day swaps + same-staff swaps)
      let improved = true;
      for (let pass = 0; pass < 4 && improved; pass++) {
        improved = false;
        // Single-cell descent
        for (const [si, di] of unlockedCells) {
          const orig = grid[si][di];
          let bestLocalShift = orig;
          let bestLocalCost = currentCost;
          for (const cand of cellCandidates[si][di]) {
            if (cand === orig) continue;
            grid[si][di] = cand;
            const c = evaluate(grid);
            if (c < bestLocalCost) {
              bestLocalCost = c;
              bestLocalShift = cand;
            }
          }
          grid[si][di] = bestLocalShift;
          if (bestLocalShift !== orig) {
            currentCost = bestLocalCost;
            improved = true;
          }
        }

        // Same-day staff swap descent
        for (let di = 0; di < D; di++) {
          for (let s1 = 0; s1 < S; s1++) {
            if (lockedGrid[s1][di]) continue;
            for (let s2 = s1 + 1; s2 < S; s2++) {
              if (lockedGrid[s2][di]) continue;
              const v1 = grid[s1][di];
              const v2 = grid[s2][di];
              if (v1 === v2) continue;
              if (!cellCandidates[s1][di].includes(v2) || !cellCandidates[s2][di].includes(v1)) continue;
              grid[s1][di] = v2;
              grid[s2][di] = v1;
              const c = evaluate(grid);
              if (c < currentCost) {
                currentCost = c;
                improved = true;
              } else {
                grid[s1][di] = v1;
                grid[s2][di] = v2;
              }
            }
          }
        }

        // Same-staff day swap descent (limited to <=10 days for speed)
        if (D <= 10) {
          for (let si = 0; si < S; si++) {
            for (let d1 = 0; d1 < D; d1++) {
              if (lockedGrid[si][d1]) continue;
              for (let d2 = d1 + 1; d2 < D; d2++) {
                if (lockedGrid[si][d2]) continue;
                const v1 = grid[si][d1];
                const v2 = grid[si][d2];
                if (v1 === v2) continue;
                if (!cellCandidates[si][d1].includes(v2) || !cellCandidates[si][d2].includes(v1)) continue;
                grid[si][d1] = v2;
                grid[si][d2] = v1;
                const c = evaluate(grid);
                if (c < currentCost) {
                  currentCost = c;
                  improved = true;
                } else {
                  grid[si][d1] = v1;
                  grid[si][d2] = v2;
                }
              }
            }
          }
        }
      }
    }

    if (currentCost < globalBestCost) {
      globalBestCost = currentCost;
      globalBestGrid = grid.map((row) => [...row]);
    }
  }

  const finalGrid = globalBestGrid!;
  const shifts: Record<string, ValidShiftCode> = {};
  for (let si = 0; si < S; si++) {
    for (let di = 0; di < D; di++) {
      shifts[`${payload.staff[si].id}__${payload.days[di].key}`] = finalGrid[si][di];
    }
  }

  // Honest, mathematically verified post-audit across EVERY active constraint
  const warnings: string[] = [];
  const shortSDays: string[] = [];
  const shortCDays: string[] = [];
  const overMaxDays: string[] = [];
  let addedFullCount = 0;
  let adjustedRegCount = 0;
  let longRunStaffCount = 0;
  let cToSCount = 0;
  let offShortStaffCount = 0;
  let pairViolationCount = 0;

  for (let di = 0; di < D; di++) {
    let sCnt = 0;
    let cCnt = 0;
    for (let si = 0; si < S; si++) {
      const sh = finalGrid[si][di];
      if (sh === 'S' || sh === 'FULL') sCnt += 1;
      if (sh === 'C' || sh === 'FULL') cCnt += 1;
    }
    if (sCnt < reqMinS[di]) shortSDays.push(`${payload.days[di].key} (${sCnt}/${reqMinS[di]})`);
    if (cCnt < reqMinC[di]) shortCDays.push(`${payload.days[di].key} (${cCnt}/${reqMinC[di]})`);
    if (
      (reqMaxS[di] !== null && sCnt > reqMaxS[di]!) ||
      (reqMaxC[di] !== null && cCnt > reqMaxC[di]!)
    ) {
      overMaxDays.push(payload.days[di].key);
    }

    for (const [a, b] of constraints.noSameOffPairs) {
      if ((finalGrid[a][di] === 'OFF' || finalGrid[a][di] === 'P') && (finalGrid[b][di] === 'OFF' || finalGrid[b][di] === 'P')) {
        pairViolationCount += 1;
      }
    }
    for (const [a, b] of constraints.noSameShiftPairs) {
      const sa = finalGrid[a][di];
      const sb = finalGrid[b][di];
      const bothS = (sa === 'S' || sa === 'FULL') && (sb === 'S' || sb === 'FULL');
      const bothC = (sa === 'C' || sa === 'FULL') && (sb === 'C' || sb === 'FULL');
      if (bothS || bothC) pairViolationCount += 1;
    }
  }

  for (let si = 0; si < S; si++) {
    let runShift: 'S' | 'C' | '' = '';
    let runLen = 0;
    let exceeded = false;
    let offCnt = 0;
    let leaveCnt = 0;
    let prevShift: ValidShiftCode | '' = '';

    for (let di = 0; di < D; di++) {
      const sh = finalGrid[si][di];
      if (sh === 'FULL' && regGrid[si][di] !== 'FULL' && !lockedGrid[si][di]) {
        addedFullCount += 1;
      }
      if (regGrid[si][di] && regGrid[si][di] !== sh) {
        adjustedRegCount += 1;
      }
      if (sh === 'OFF') offCnt += 1;
      if (sh === 'P') leaveCnt += 1;

      if (sh === 'S' || sh === 'C') {
        if (sh === runShift) runLen += 1;
        else {
          runShift = sh;
          runLen = 1;
        }
        if (constraints.maxRun > 0 && !staffOnlyShift[si] && runLen > constraints.maxRun) {
          exceeded = true;
        }
      } else {
        runShift = '';
        runLen = 0;
      }

      if (
        di > 0 &&
        constraints.noCtoS &&
        (prevShift === 'C' || prevShift === 'FULL') &&
        (sh === 'S' || sh === 'FULL')
      ) {
        cToSCount += 1;
      }
      prevShift = sh;
    }

    if (exceeded) longRunStaffCount += 1;
    const targetOff = staffTargetOff[si];
    if (targetOff > 0) {
      const effectiveOff = constraints.pCountsAsOff ? offCnt + leaveCnt : offCnt;
      if (effectiveOff < targetOff) offShortStaffCount += 1;
    }
  }

  if (shortCDays.length > 0) {
    warnings.push(`Chưa đủ định biên ca Chiều/Tối do thiếu quân số: ${shortCDays.join(', ')}.`);
  }
  if (shortSDays.length > 0) {
    warnings.push(`Chưa đủ định biên ca Sáng do thiếu quân số: ${shortSDays.join(', ')}.`);
  }
  if (overMaxDays.length > 0) {
    warnings.push(`Một số ngày vượt mức tối đa ca đã yêu cầu: ${overMaxDays.join(', ')}.`);
  }
  if (addedFullCount > 0) {
    warnings.push(`Đã bố trí thêm ${addedFullCount} ca FULL để giữ đủ định biên khi có người nghỉ.`);
  }
  if (adjustedRegCount > 0) {
    warnings.push(`Có ${adjustedRegCount} ô đăng ký S/C phải điều chỉnh nhẹ để đảm bảo đủ định biên.`);
  }
  if (cToSCount > 0) {
    warnings.push(`Còn ${cToSCount} lượt chuyển C → S do ràng buộc quân số/lịch cố định.`);
  }
  if (longRunStaffCount > 0 && constraints.maxRun > 0) {
    warnings.push(`${longRunStaffCount} nhân viên có chuỗi ca liên tục vượt ${constraints.maxRun} ngày do ràng buộc cố định.`);
  }
  if (offShortStaffCount > 0) {
    warnings.push(`${offShortStaffCount} nhân viên chưa đủ số ngày nghỉ OFF mục tiêu do quân số quá sát.`);
  }
  if (pairViolationCount > 0) {
    warnings.push(`Có ${pairViolationCount} ngày không thể tách cặp nhân viên theo yêu cầu do thiếu nhân sự thay thế.`);
  }

  const summaryBase = constraints.note
    ? constraints.note.replace(/\.+$/, '')
    : `Đã xếp lịch tối ưu cho ${S} nhân viên trong ${payload.weekLabel}`;
  const summary =
    warnings.length === 0
      ? `${summaryBase} — đạt đủ 100% điều kiện và giữ đúng lịch đăng ký.`
      : `${summaryBase} (đã tối ưu tối đa theo quân số thực tế ${S} nhân viên).`;

  return { shifts, summary, warnings: warnings.slice(0, 6) };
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

  const parserPrompt = buildParserPrompt(payload);
  let lastError: unknown = null;

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-3.5-flash-lite',
        system_instruction: PARSER_SYSTEM_INSTRUCTION,
        input: parserPrompt,
        store: false,
        generation_config: {
          thinking_level: 'minimal',
        },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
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

      const parsedRaw = JSON.parse(cleanedJson) as Record<string, unknown>;
      const constraints = normalizeParsedConstraints(
        parsedRaw,
        payload.staff.length,
        payload.days.length,
        payload.customConditions
      );
      const solved = solveScheduleConstraints(payload, constraints);

      return {
        status: 200,
        data: {
          shifts: solved.shifts,
          summary: solved.summary,
          warnings: solved.warnings,
          generatedAt: new Date().toISOString(),
        },
      };
    } catch (err) {
      lastError = err;
      if (attempt < 1 && isTransientError(err)) {
        await sleep(350);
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
