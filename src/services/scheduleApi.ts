import {
  DECEMBER_2026_DAYS,
  type ScheduleStaffMember,
  type ShiftCode,
  type WorkScheduleStore,
} from '../data/workScheduleData';

export const SCHEDULE_API_URL =
  'https://script.google.com/macros/s/AKfycbyU9xAuQ1XF99xrvDIb2uZ85E-zgWSGdWpokXtHxHWtzfPYipdPpePxL8Ow63rBd-wH/exec';

export const SCHEDULE_SHEET_NAME = 'T12';

const VALID_SHIFTS = new Set<ShiftCode>(['', 'S', 'C', 'OFF', 'FULL', 'P']);

function normalizeShift(raw: unknown): ShiftCode {
  const s = String(raw ?? '')
    .trim()
    .toUpperCase();
  if (s === 'F' || s === 'FULL') return 'FULL';
  if (s === 'P' || s === 'PHÉP' || s === 'PHEP') return 'P';
  if (s === 'S' || s === 'C' || s === 'OFF') return s;
  return VALID_SHIFTS.has(s as ShiftCode) ? (s as ShiftCode) : '';
}

function parseHeaderDayKey(val: unknown): string | null {
  if (val === null || val === undefined || val === '') return null;
  const s = String(val).trim();

  // ISO timestamp from Apps Script (e.g. "2026-11-30T17:00:00.000Z" in VN UTC+7 -> "01-12")
  if (/^\d{4}-\d{2}-\d{2}T/.test(s)) {
    const parsed = new Date(s);
    if (!Number.isNaN(parsed.getTime())) {
      const vn = new Date(parsed.getTime() + 7 * 60 * 60 * 1000);
      const dd = String(vn.getUTCDate()).padStart(2, '0');
      const mm = String(vn.getUTCMonth() + 1).padStart(2, '0');
      return `${dd}-${mm}`;
    }
  }

  // DD-MM or DD/MM
  const dm = s.match(/^(\d{1,2})[/-](\d{1,2})/);
  if (dm) {
    return `${dm[1].padStart(2, '0')}-${dm[2].padStart(2, '0')}`;
  }

  // YYYY-MM-DD
  const ymd = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (ymd) {
    return `${ymd[3]}-${ymd[2]}`;
  }

  return null;
}

function parseT12Grid(rows: unknown[][]): WorkScheduleStore | null {
  if (!Array.isArray(rows) || rows.length < 3) return null;

  // Locate header row containing "Mã NV" or "Họ tên NV"
  let headerIdx = rows.findIndex((r) =>
    Array.isArray(r) &&
    r.some((cell) => {
      const t = String(cell ?? '').trim().toLowerCase();
      return t === 'mã nv' || t === 'họ tên nv';
    })
  );
  if (headerIdx < 0) headerIdx = 1;

  const headerRow = rows[headerIdx] || [];
  let codeCol = headerRow.findIndex(
    (c) => String(c ?? '').trim().toLowerCase() === 'mã nv'
  );
  let nameCol = headerRow.findIndex(
    (c) => String(c ?? '').trim().toLowerCase().includes('họ tên')
  );
  if (codeCol < 0) codeCol = 1;
  if (nameCol < 0) nameCol = 2;

  const dayCols: Array<{ col: number; key: string }> = [];
  for (let c = Math.max(codeCol, nameCol) + 1; c < headerRow.length; c++) {
    const key = parseHeaderDayKey(headerRow[c]);
    if (key) {
      dayCols.push({ col: c, key });
    }
  }

  // Fallback to Dec 01..31 starting at col 3 if header dates weren't parsed
  if (dayCols.length === 0) {
    DECEMBER_2026_DAYS.forEach((d, idx) => {
      dayCols.push({ col: 3 + idx, key: d.key });
    });
  }

  const staff: ScheduleStaffMember[] = [];
  const staffIds = new Set<string>();
  const shifts: Record<string, ShiftCode> = {};
  const registrations: Record<string, ShiftCode> = {};

  for (let rIdx = headerIdx + 1; rIdx < rows.length; rIdx++) {
    const r = rows[rIdx] || [];
    const marker = String(r[0] ?? '').trim();
    const code = String(r[codeCol] ?? '').normalize('NFC').trim();
    const name = String(r[nameCol] ?? '').normalize('NFC').trim();

    // Skip weekday sub-header row (e.g. R3 with empty code & name)
    if (!code && !name) continue;

    const id = code || `NV${rIdx}`;
    const isRegistrationRow = marker.toUpperCase() === '__DK__';

    if (isRegistrationRow) {
      for (const dc of dayCols) {
        const val = normalizeShift(r[dc.col]);
        if (val) {
          registrations[`${id}__${dc.key}`] = val;
        }
      }
      continue;
    }

    if (!staffIds.has(id)) {
      staffIds.add(id);
      staff.push({ id, code: id, name: name || id });
    }

    for (const dc of dayCols) {
      const val = normalizeShift(r[dc.col]);
      if (val) {
        shifts[`${id}__${dc.key}`] = val;
      }
    }
  }

  if (staff.length === 0) return null;
  return { staff, shifts, registrations };
}

export async function fetchWorkScheduleFromSheet(): Promise<WorkScheduleStore | null> {
  if (!SCHEDULE_API_URL) return null;
  const res = await fetch(
    `${SCHEDULE_API_URL}?sheet=${encodeURIComponent(SCHEDULE_SHEET_NAME)}`,
    {
      method: 'GET',
      redirect: 'follow',
      cache: 'no-store',
    }
  );
  if (!res.ok) {
    throw new Error(`Không thể tải lịch làm việc (HTTP ${res.status}).`);
  }
  const text = await res.text();
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('Dữ liệu Lịch làm việc trả về không đúng định dạng JSON.');
  }
  if (parsed && typeof parsed === 'object' && 'error' in parsed) {
    throw new Error(String((parsed as { error: unknown }).error));
  }
  if (Array.isArray(parsed)) {
    return parseT12Grid(parsed as unknown[][]);
  }
  return null;
}

export async function saveWorkScheduleToSheet(
  store: WorkScheduleStore
): Promise<{ synced: boolean }> {
  if (!SCHEDULE_API_URL) return { synced: false };
  try {
    const dayKeys = DECEMBER_2026_DAYS.map((d) => d.key);
    const res = await fetch(SCHEDULE_API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8',
      },
      redirect: 'follow',
      body: JSON.stringify({
        action: 'save_t12',
        sheet: SCHEDULE_SHEET_NAME,
        dayKeys,
        staff: store.staff,
        shifts: store.shifts,
        registrations: store.registrations,
      }),
    });
    if (!res.ok) return { synced: false };
    const txt = await res.text();
    if (!txt || txt.includes('<!DOCTYPE')) return { synced: false };
    const json = JSON.parse(txt) as Record<string, unknown>;
    return { synced: Boolean(json.saved === true || json.status === 'success') };
  } catch {
    return { synced: false };
  }
}
