import type { ScheduleDayInfo, ScheduleStaffMember, ShiftCode } from '../data/workScheduleData';

export type AiProposedShiftCode = 'S' | 'C' | 'OFF' | 'FULL' | 'P';

export interface AiScheduleRequest {
  year: number;
  month: number;
  weekLabel: string;
  days: Array<Pick<ScheduleDayInfo, 'key' | 'iso' | 'weekdayLabel' | 'isWeekend'>>;
  staff: Array<Pick<ScheduleStaffMember, 'id' | 'name' | 'code'>>;
  registrations: Record<string, ShiftCode>;
  currentShifts: Record<string, ShiftCode>;
  customConditions: string;
  keepExistingShifts?: boolean;
}

export interface AiScheduleResponseData {
  shifts: Record<string, AiProposedShiftCode>;
  summary: string;
  warnings: string[];
  generatedAt: string;
}

const SAVED_CONDITIONS_KEY = 'ht23_ai_schedule_conditions_v1';

export function loadSavedAiScheduleConditions(): string {
  try {
    return localStorage.getItem(SAVED_CONDITIONS_KEY) || '';
  } catch {
    return '';
  }
}

export function saveAiScheduleConditions(value: string): void {
  try {
    const trimmed = value.trim();
    if (trimmed) {
      localStorage.setItem(SAVED_CONDITIONS_KEY, trimmed);
    } else {
      localStorage.removeItem(SAVED_CONDITIONS_KEY);
    }
  } catch {
    // Ignore storage quota errors
  }
}

export async function requestAiWorkSchedule(
  payload: AiScheduleRequest
): Promise<AiScheduleResponseData> {
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 58_000);

  try {
    const response = await fetch('/api/ai/schedule-shifts', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    const contentType = response.headers.get('content-type') || '';
    const isJson = contentType.includes('application/json');
    const data = isJson ? ((await response.json().catch(() => null)) as Record<string, unknown> | null) : null;

    if (!response.ok) {
      const serverError =
        data && typeof data.error === 'string' && data.error.trim()
          ? data.error.trim()
          : response.status === 429
          ? 'Bạn gửi yêu cầu quá nhanh, vui lòng đợi vài giây rồi thử lại.'
          : 'Không thể xếp ca bằng AI lúc này. Vui lòng thử lại.';
      throw new Error(serverError);
    }

    const result = data?.result as AiScheduleResponseData | undefined;
    if (!result || !result.shifts || typeof result.shifts !== 'object') {
      throw new Error('Phản hồi xếp ca từ AI không hợp lệ.');
    }

    return result;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error('AI xếp ca mất quá nhiều thời gian. Vui lòng thử lại.');
    }
    throw err instanceof Error ? err : new Error('Không thể kết nối máy chủ xếp ca AI.');
  } finally {
    window.clearTimeout(timeoutId);
  }
}
