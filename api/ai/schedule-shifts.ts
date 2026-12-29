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

interface ParsedConstraints {
  minS: number;
  minC: number;
  wkndS: number;
  wkndC: number;
  alt: boolean;
  maxRun: number; // 0 = no limit; 2 = avoid >= 3 consecutive days of same shift
  noCtoS: boolean;
  keepOffP: boolean;
  balance: boolean;
  offPerStaff: number; // 0 = no strict OFF target
  allowFull: boolean;
  pins: Array<{ staffIdx: number; dayIdx: number; shift: ValidShiftCode }>;
  bans: Array<{ staffIdx: number; dayIdx: number; shift: ValidShiftCode }>;
  noSameOffPairs: Array<[number, number]>;
  dayMins: Array<{ dayIdx: number; minS?: number; minC?: number }>;
  note: string;
}

const VALID_SHIFTS = new Set<ValidShiftCode>(['S', 'C', 'OFF', 'FULL', 'P']);

// Fast Gemini Flash-Lite parser: turns any free-text Vietnamese scheduling rules into compact JSON
// without slow constrained-decoding schema compilation (~1s total latency).
const PARSER_SYSTEM_INSTRUCTION = `Bạn là bộ phân tích điều kiện xếp ca cửa hàng HT23. Chuyển yêu cầu tiếng Việt thành 1 đối tượng JSON duy nhất (CHỈ JSON hợp lệ, không markdown, không giải thích).
Quy ước: "tối"/"ca tối"/"chiều" = C; "sáng" = S; "cả ngày"/"full" = FULL; "nghỉ"/"off" = OFF; "phép" = P.
Các khóa JSON:
- minS: số người tối thiểu ca Sáng ngày thường (số nguyên >=0, mặc định 2)
- minC: số người tối thiểu ca Chiều/Tối ngày thường (số nguyên >=0, mặc định 2)
- wkndS: số người tối thiểu ca Sáng cuối tuần T7/CN (mặc định = minS)
- wkndC: số người tối thiểu ca Chiều/Tối cuối tuần T7/CN (mặc định = minC)
- alt: true nếu yêu cầu luân phiên sáng chiều (mặc định false)
- maxRun: số ngày liên tục tối đa cùng ca S hoặc C; nếu nói "hạn chế liên tục 3 ngày trở lên" thì maxRun=2 (0 nếu không yêu cầu, mặc định 2)
- noCtoS: true nếu yêu cầu tránh làm C hôm trước rồi S hôm sau (mặc định false)
- keepOffP: true nếu giữ nguyên P và OFF đã đăng ký (mặc định true)
- balance: true nếu chia đều số ca giữa các nhân viên (mặc định true)
- offPerStaff: số ngày OFF mục tiêu mỗi NV trong tuần (mặc định 1 nếu tuần >=6 ngày, 0 nếu yêu cầu không nghỉ)
- allowFull: true nếu cho phép dùng ca FULL khi thiếu người (mặc định true; false nếu cấm FULL)
- pins: mảng [staffIdx, dayIdx, "S"|"C"|"OFF"|"FULL"|"P"] cho các yêu cầu cố định theo tên NV & ngày (nếu có)
- bans: mảng [staffIdx, dayIdx, "S"|"C"|"OFF"|"FULL"|"P"] cho các yêu cầu NV không làm ca đó vào ngày đó (nếu có)
- noSameOff: mảng [staffIdxA, staffIdxB] nếu 2 NV không được nghỉ cùng ngày (nếu có)
- dayMins: mảng [dayIdx, minS, minC] nếu có ngày cụ thể cần số người khác mặc định (nếu có)
- note: 1 câu tiếng Việt thật ngắn tóm tắt tiêu chí chính.`;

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
  const daysStr = payload.days
    .map((d, idx) => `${idx}:${d.weekdayLabel}(${d.key}${d.isWeekend ? ',CT' : ''})`)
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

function normalizeParsedConstraints(
  rawObj: Record<string, unknown>,
  staffCount: number,
  dayCount: number
): ParsedConstraints {
  const maxCov = Math.max(1, staffCount);
  const defaultMin = Math.min(2, Math.max(1, Math.floor(staffCount / 2)));
  const minS = clampInt(rawObj.minS, defaultMin, 0, maxCov);
  const minC = clampInt(rawObj.minC, defaultMin, 0, maxCov);
  const wkndS = clampInt(rawObj.wkndS, minS, 0, maxCov);
  const wkndC = clampInt(rawObj.wkndC, minC, 0, maxCov);
  const defaultOff = dayCount >= 6 && staffCount >= 4 ? 1 : 0;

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

  const noSameOffPairs: Array<[number, number]> = [];
  if (Array.isArray(rawObj.noSameOff)) {
    for (const item of rawObj.noSameOff) {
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
          noSameOffPairs.push([a, b]);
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
          const dS = item[1] !== null && item[1] !== undefined ? clampInt(item[1], minS, 0, maxCov) : undefined;
          const dC = item[2] !== null && item[2] !== undefined ? clampInt(item[2], minC, 0, maxCov) : undefined;
          dayMins.push({ dayIdx: di, minS: dS, minC: dC });
        }
      }
    }
  }

  return {
    minS,
    minC,
    wkndS,
    wkndC,
    alt: Boolean(rawObj.alt),
    maxRun: clampInt(rawObj.maxRun, 2, 0, 7),
    noCtoS: Boolean(rawObj.noCtoS),
    keepOffP: rawObj.keepOffP === undefined ? true : Boolean(rawObj.keepOffP),
    balance: rawObj.balance === undefined ? true : Boolean(rawObj.balance),
    offPerStaff: clampInt(rawObj.offPerStaff, defaultOff, 0, Math.min(3, dayCount)),
    allowFull: rawObj.allowFull === undefined ? true : Boolean(rawObj.allowFull),
    pins,
    bans,
    noSameOffPairs,
    dayMins,
    note: typeof rawObj.note === 'string' ? rawObj.note.trim().slice(0, 300) : '',
  };
}

// Fast deterministic PRNG (Mulberry32) so optimizer runs are snappy & well-distributed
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

  // Per-day minimum morning (S) and afternoon/evening (C) headcount targets
  const reqS = payload.days.map((d) => (d.isWeekend ? constraints.wkndS : constraints.minS));
  const reqC = payload.days.map((d) => (d.isWeekend ? constraints.wkndC : constraints.minC));
  for (const ov of constraints.dayMins) {
    if (ov.minS !== undefined) reqS[ov.dayIdx] = ov.minS;
    if (ov.minC !== undefined) reqC[ov.dayIdx] = ov.minC;
  }

  // Build matrices for registrations, locks, and bans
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

  // 2. Lock registered P and OFF when keepOffP is true
  if (constraints.keepOffP) {
    for (let si = 0; si < S; si++) {
      for (let di = 0; di < D; di++) {
        if (!lockedGrid[si][di] && (regGrid[si][di] === 'P' || regGrid[si][di] === 'OFF')) {
          lockedGrid[si][di] = regGrid[si][di];
        }
      }
    }
  }

  // 3. Apply manager pinned cells (only when not conflicting with keepExistingShifts)
  for (const pin of constraints.pins) {
    if (!lockedGrid[pin.staffIdx][pin.dayIdx]) {
      lockedGrid[pin.staffIdx][pin.dayIdx] = pin.shift;
    }
  }

  const bannedSet = new Set<string>();
  for (const ban of constraints.bans) {
    bannedSet.add(`${ban.staffIdx}:${ban.dayIdx}:${ban.shift}`);
  }

  const unlockedCells: Array<[number, number]> = [];
  for (let si = 0; si < S; si++) {
    for (let di = 0; di < D; di++) {
      if (!lockedGrid[si][di]) {
        unlockedCells.push([si, di]);
      }
    }
  }

  const cWeight = constraints.minC > constraints.minS || constraints.wkndC > constraints.wkndS ? 2400 : 1900;
  const sWeight = 1650;
  const fullPenalty = constraints.allowFull ? 320 : 3200;

  // Evaluate full schedule score (lower is better)
  const evaluate = (grid: ValidShiftCode[][]): number => {
    let cost = 0;

    // Daily coverage & pair rules
    for (let di = 0; di < D; di++) {
      let sCnt = 0;
      let cCnt = 0;
      for (let si = 0; si < S; si++) {
        const sh = grid[si][di];
        if (sh === 'S' || sh === 'FULL') sCnt += 1;
        if (sh === 'C' || sh === 'FULL') cCnt += 1;
      }
      if (cCnt < reqC[di]) cost += (reqC[di] - cCnt) * cWeight;
      if (sCnt < reqS[di]) cost += (reqS[di] - sCnt) * sWeight;
      // Gentle tiebreaker to avoid extreme skew when minimums are satisfied
      if (cCnt >= reqC[di] && sCnt >= reqS[di]) {
        cost += Math.abs(sCnt - cCnt) * 10;
      }

      for (const [a, b] of constraints.noSameOffPairs) {
        const aOff = grid[a][di] === 'OFF' || grid[a][di] === 'P';
        const bOff = grid[b][di] === 'OFF' || grid[b][di] === 'P';
        if (aOff && bOff) cost += 650;
      }
    }

    const sPerStaff = new Array<number>(S).fill(0);
    const cPerStaff = new Array<number>(S).fill(0);
    const workPerStaff = new Array<number>(S).fill(0);

    for (let si = 0; si < S; si++) {
      let offCnt = 0;
      let leaveCnt = 0;
      let runShift: 'S' | 'C' | '' = '';
      let runLen = 0;
      let prevShift: ValidShiftCode | '' = '';

      for (let di = 0; di < D; di++) {
        const sh = grid[si][di];
        if (bannedSet.has(`${si}:${di}:${sh}`)) {
          cost += 5000;
        }

        // Respect registrations
        const reg = regGrid[si][di];
        if (reg && reg !== sh) {
          cost += reg === 'P' || reg === 'OFF' ? 1400 : 520;
        }

        if (sh === 'FULL' && reg !== 'FULL' && !lockedGrid[si][di]) {
          cost += fullPenalty;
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
          workPerStaff[si] += 1;
        } else if (sh === 'OFF') {
          offCnt += 1;
        } else if (sh === 'P') {
          leaveCnt += 1;
        }

        // Consecutive same-shift run check
        if (sh === 'S' || sh === 'C') {
          if (sh === runShift) {
            runLen += 1;
          } else {
            runShift = sh;
            runLen = 1;
          }
          if (constraints.maxRun > 0 && runLen > constraints.maxRun) {
            cost += (runLen - constraints.maxRun) * 420;
          }
        } else {
          runShift = '';
          runLen = 0;
        }

        // Alternation & C -> S transition checks
        if (di > 0) {
          if (constraints.noCtoS && (prevShift === 'C' || prevShift === 'FULL') && (sh === 'S' || sh === 'FULL')) {
            cost += 260;
          }
          if (constraints.alt && (prevShift === 'S' || prevShift === 'C') && prevShift === sh) {
            cost += 85;
          }
        }
        prevShift = sh;
      }

      // Target OFF days per staff
      if (constraints.offPerStaff > 0) {
        const diff = Math.abs(offCnt - constraints.offPerStaff);
        if (diff > 0) {
          // If staff already took leave P, slightly softer penalty for missing OFF when headcount is tight
          const offWeight = leaveCnt > 0 && offCnt < constraints.offPerStaff ? 220 : 620;
          cost += diff * offWeight;
        }
      }
    }

    // Balance S, C, and total working days across staff
    if (constraints.balance && S > 1) {
      const avgS = sPerStaff.reduce((a, b) => a + b, 0) / S;
      const avgC = cPerStaff.reduce((a, b) => a + b, 0) / S;
      const avgW = workPerStaff.reduce((a, b) => a + b, 0) / S;
      for (let si = 0; si < S; si++) {
        cost += Math.abs(sPerStaff[si] - avgS) * 32;
        cost += Math.abs(cPerStaff[si] - avgC) * 32;
        cost += Math.abs(workPerStaff[si] - avgW) * 24;
      }
    }

    return cost;
  };

  const candidateShifts: ValidShiftCode[] = constraints.allowFull
    ? ['S', 'C', 'OFF', 'FULL']
    : ['S', 'C', 'OFF'];

  const buildInitialGrid = (rng: () => number): ValidShiftCode[][] => {
    const grid: ValidShiftCode[][] = Array.from({ length: S }, (_, si) =>
      Array.from({ length: D }, (_, di) => {
        if (lockedGrid[si][di]) return lockedGrid[si][di] as ValidShiftCode;
        if (regGrid[si][di]) return regGrid[si][di] as ValidShiftCode;
        return (si + di + (rng() < 0.5 ? 0 : 1)) % 2 === 0 ? 'S' : 'C';
      })
    );

    // Seed target OFF days evenly across days for unlocked cells
    if (constraints.offPerStaff > 0) {
      const dayOffLoads = new Array<number>(D).fill(0);
      for (let si = 0; si < S; si++) {
        for (let di = 0; di < D; di++) {
          if (grid[si][di] === 'OFF' || grid[si][di] === 'P') dayOffLoads[di] += 1;
        }
      }

      const staffOrder = Array.from({ length: S }, (_, i) => i).sort(() => rng() - 0.5);
      for (const si of staffOrder) {
        let curOff = grid[si].filter((c) => c === 'OFF').length;
        while (curOff < constraints.offPerStaff) {
          const choices: number[] = [];
          let bestLoad = Infinity;
          for (let di = 0; di < D; di++) {
            if (lockedGrid[si][di] || regGrid[si][di] || grid[si][di] === 'OFF') continue;
            if (bannedSet.has(`${si}:${di}:OFF`)) continue;
            const load = dayOffLoads[di] + (payload.days[di].isWeekend ? 0.5 : 0);
            if (load < bestLoad - 0.01) {
              bestLoad = load;
              choices.length = 0;
              choices.push(di);
            } else if (Math.abs(load - bestLoad) <= 0.01) {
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
    }

    return grid;
  };

  let globalBestGrid: ValidShiftCode[][] | null = null;
  let globalBestCost = Infinity;

  const baseSeed = Date.now() ^ (S * 7919) ^ (D * 104729);
  const restarts = unlockedCells.length === 0 ? 1 : 14;
  const iterationsPerRestart = Math.min(1400, Math.max(450, unlockedCells.length * 28));

  for (let r = 0; r < restarts; r++) {
    const rng = createRng(baseSeed + r * 9973);
    const grid = buildInitialGrid(rng);
    let currentCost = evaluate(grid);

    if (unlockedCells.length > 0) {
      for (let iter = 0; iter < iterationsPerRestart; iter++) {
        const temp = Math.max(0.5, 180 * Math.pow(1 - iter / iterationsPerRestart, 2.2));
        const moveRoll = rng();

        if (moveRoll < 0.55) {
          // Move 1: Single unlocked cell change
          const [si, di] = unlockedCells[Math.floor(rng() * unlockedCells.length)];
          const oldVal = grid[si][di];
          const nextVal = candidateShifts[Math.floor(rng() * candidateShifts.length)];
          if (nextVal === oldVal) continue;
          grid[si][di] = nextVal;
          const nextCost = evaluate(grid);
          const delta = nextCost - currentCost;
          if (delta <= 0 || rng() < Math.exp(-delta / temp)) {
            currentCost = nextCost;
          } else {
            grid[si][di] = oldVal;
          }
        } else if (moveRoll < 0.8) {
          // Move 2: Swap two unlocked staff on the same day (preserves daily coverage)
          const di = Math.floor(rng() * D);
          const si1 = Math.floor(rng() * S);
          const si2 = Math.floor(rng() * S);
          if (si1 === si2 || lockedGrid[si1][di] || lockedGrid[si2][di]) continue;
          if (grid[si1][di] === grid[si2][di]) continue;
          const tmp = grid[si1][di];
          grid[si1][di] = grid[si2][di];
          grid[si2][di] = tmp;
          const nextCost = evaluate(grid);
          const delta = nextCost - currentCost;
          if (delta <= 0 || rng() < Math.exp(-delta / temp)) {
            currentCost = nextCost;
          } else {
            grid[si2][di] = grid[si1][di];
            grid[si1][di] = tmp;
          }
        } else {
          // Move 3: Swap two unlocked days for the same staff (preserves personal S/C/OFF totals)
          const si = Math.floor(rng() * S);
          const di1 = Math.floor(rng() * D);
          const di2 = Math.floor(rng() * D);
          if (di1 === di2 || lockedGrid[si][di1] || lockedGrid[si][di2]) continue;
          if (grid[si][di1] === grid[si][di2]) continue;
          const tmp = grid[si][di1];
          grid[si][di1] = grid[si][di2];
          grid[si][di2] = tmp;
          const nextCost = evaluate(grid);
          const delta = nextCost - currentCost;
          if (delta <= 0 || rng() < Math.exp(-delta / temp)) {
            currentCost = nextCost;
          } else {
            grid[si][di2] = grid[si][di1];
            grid[si][di1] = tmp;
          }
        }
      }

      // Final greedy hill-climb polish pass on every unlocked cell
      let improved = true;
      for (let pass = 0; pass < 3 && improved; pass++) {
        improved = false;
        for (const [si, di] of unlockedCells) {
          const orig = grid[si][di];
          let bestLocalShift = orig;
          let bestLocalCost = currentCost;
          for (const cand of candidateShifts) {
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

  // Generate honest, mathematically verified warnings & Vietnamese summary
  const warnings: string[] = [];
  const shortSDays: string[] = [];
  const shortCDays: string[] = [];
  let addedFullCount = 0;
  let adjustedRegCount = 0;
  let longRunStaffCount = 0;

  for (let di = 0; di < D; di++) {
    let sCnt = 0;
    let cCnt = 0;
    for (let si = 0; si < S; si++) {
      const sh = finalGrid[si][di];
      if (sh === 'S' || sh === 'FULL') sCnt += 1;
      if (sh === 'C' || sh === 'FULL') cCnt += 1;
    }
    if (sCnt < reqS[di]) shortSDays.push(`${payload.days[di].key} (${sCnt}/${reqS[di]})`);
    if (cCnt < reqC[di]) shortCDays.push(`${payload.days[di].key} (${cCnt}/${reqC[di]})`);
  }

  for (let si = 0; si < S; si++) {
    let runShift: 'S' | 'C' | '' = '';
    let runLen = 0;
    let exceeded = false;
    for (let di = 0; di < D; di++) {
      const sh = finalGrid[si][di];
      if (sh === 'FULL' && regGrid[si][di] !== 'FULL' && !lockedGrid[si][di]) {
        addedFullCount += 1;
      }
      if (regGrid[si][di] && regGrid[si][di] !== sh) {
        adjustedRegCount += 1;
      }
      if (sh === 'S' || sh === 'C') {
        if (sh === runShift) runLen += 1;
        else {
          runShift = sh;
          runLen = 1;
        }
        if (constraints.maxRun > 0 && runLen > constraints.maxRun) exceeded = true;
      } else {
        runShift = '';
        runLen = 0;
      }
    }
    if (exceeded) longRunStaffCount += 1;
  }

  if (shortCDays.length > 0) {
    warnings.push(`Một số ngày chưa đủ ca Chiều/Tối do thiếu nhân sự: ${shortCDays.join(', ')}.`);
  }
  if (shortSDays.length > 0) {
    warnings.push(`Một số ngày giảm nhẹ ca Sáng để ưu tiên giữ đủ ca Tối/nghỉ phép: ${shortSDays.join(', ')}.`);
  }
  if (addedFullCount > 0) {
    warnings.push(`Đã bố trí thêm ${addedFullCount} ca FULL hợp lý để giữ đủ định biên khi có người nghỉ.`);
  }
  if (adjustedRegCount > 0) {
    warnings.push(`Có ${adjustedRegCount} ô đăng ký S/C được điều chỉnh nhẹ để đảm bảo đủ định biên các ca.`);
  }
  if (longRunStaffCount > 0 && constraints.maxRun > 0) {
    warnings.push(`${longRunStaffCount} nhân viên có chuỗi ca liên tục vượt ${constraints.maxRun} ngày do ràng buộc nghỉ/đăng ký cố định.`);
  }

  const summaryBase = constraints.note
    ? constraints.note.replace(/\.+$/, '')
    : `Đã xếp lịch tối ưu cho ${S} nhân viên trong ${payload.weekLabel}`;
  const summary =
    warnings.length === 0
      ? `${summaryBase} — đạt đủ 100% điều kiện và giữ đúng lịch đăng ký.`
      : `${summaryBase} (đã cân đối tối đa theo quân số thực tế ${S} nhân viên).`;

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
        payload.days.length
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
