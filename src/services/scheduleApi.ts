import type { User } from 'firebase/auth';
import {
  deleteDoc,
  doc,
  getDoc,
  onSnapshot,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../firebase';
import {
  DEFAULT_SCHEDULE_MONTH,
  DEFAULT_SCHEDULE_YEAR,
  isJewelerStaffMember,
  pruneExpiredLocalWorkSchedules,
  resolveStaffPhone,
  type ScheduleStaffMember,
  type ShiftCode,
  type WorkScheduleStore,
} from '../data/workScheduleData';

const VALID_SHIFTS = new Set<ShiftCode>(['S', 'C', 'OFF', 'FULL', 'P', 'HC2']);

export interface CloudWorkScheduleResult {
  store: WorkScheduleStore;
  isLocked: boolean;
}

export interface SaveScheduleCloudResult {
  synced: boolean;
  reason?: 'not-signed-in' | 'permission-denied' | 'error';
  errorMessage?: string;
}

export function formatScheduleMonthId(
  year: number = DEFAULT_SCHEDULE_YEAR,
  month: number = DEFAULT_SCHEDULE_MONTH
): string {
  const safeYear = Math.min(2035, Math.max(2024, Math.trunc(year)));
  const safeMonth = Math.min(12, Math.max(1, Math.trunc(month)));
  return `${safeYear}-${String(safeMonth).padStart(2, '0')}`;
}

function normalizeShift(raw: unknown): ShiftCode {
  const s = String(raw ?? '')
    .trim()
    .toUpperCase();
  if (s === 'F' || s === 'FULL') return 'FULL';
  if (s === 'HC2' || s === 'HC') return 'HC2';
  if (s === 'N') return 'OFF';
  if (s === 'S2') return 'S';
  if (s === 'C2') return 'C';
  if (s === 'P' || s === 'PHÉP' || s === 'PHEP') return 'P';
  if (s === 'S' || s === 'C' || s === 'OFF') return s;
  return VALID_SHIFTS.has(s as ShiftCode) ? (s as ShiftCode) : '';
}

function sanitizeStaffCode(raw?: string | null): string {
  const cleaned = String(raw ?? '')
    .trim()
    .replace(/[^A-Za-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32);
  return cleaned || 'HT23';
}

function sanitizeStaffName(raw?: string | null, fallback = 'Nhân viên HT23'): string {
  const cleaned = String(raw ?? '').trim().slice(0, 100);
  return cleaned || fallback;
}

function sanitizeStaffList(staff: ScheduleStaffMember[]): ScheduleStaffMember[] {
  const result: ScheduleStaffMember[] = [];
  const seen = new Set<string>();
  for (const item of staff) {
    if (result.length >= 60) break;
    const id = String(item.id || item.code || '')
      .trim()
      .slice(0, 64);
    const name = String(item.name || id)
      .trim()
      .slice(0, 100);
    const code = String(item.code || id)
      .trim()
      .slice(0, 32);
    if (!id || !name || !code || seen.has(id)) continue;
    if (isJewelerStaffMember(code, name)) continue;
    seen.add(id);
    const phone = resolveStaffPhone({ code, name, phone: item.phone });
    result.push({ id, name, code, phone });
  }
  return result;
}

function sanitizeShiftMap(
  raw?: Record<string, unknown> | null
): Record<string, ShiftCode> {
  const cleaned: Record<string, ShiftCode> = {};
  if (!raw || typeof raw !== 'object') return cleaned;
  let count = 0;
  for (const [k, v] of Object.entries(raw)) {
    if (count >= 2500) break;
    const shift = normalizeShift(v);
    if (shift && k.trim()) {
      cleaned[k.trim()] = shift;
      count += 1;
    }
  }
  return cleaned;
}

function parseCloudScheduleDoc(data: Record<string, unknown>): CloudWorkScheduleResult | null {
  const rawStaff = Array.isArray(data.staff) ? data.staff : [];
  const staff = sanitizeStaffList(
    rawStaff
      .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object'))
      .map((s) => ({
        id: String(s.id ?? ''),
        name: String(s.name ?? ''),
        code: String(s.code ?? ''),
        phone: typeof s.phone === 'string' ? s.phone : undefined,
      }))
  );
  if (staff.length === 0) return null;

  const shifts = sanitizeShiftMap(
    (data.shifts as Record<string, unknown> | undefined) || {}
  );
  const registrations = sanitizeShiftMap(
    (data.registrations as Record<string, unknown> | undefined) || {}
  );
  const isLocked = Boolean(data.isLocked);

  return {
    store: { staff, shifts, registrations },
    isLocked,
  };
}

export async function ensureScheduleMembership(
  user: User,
  staffInfo?: { code?: string; name?: string }
): Promise<void> {
  const path = `schedule_members/${user.uid}`;
  const memberRef = doc(db, 'schedule_members', user.uid);
  const staffCode = sanitizeStaffCode(staffInfo?.code || user.email?.split('@')[0]);
  const staffName = sanitizeStaffName(staffInfo?.name || user.displayName || user.email);

  const attemptWrite = async () => {
    const snap = await getDoc(memberRef);
    if (!snap.exists()) {
      await setDoc(memberRef, {
        uid: user.uid,
        staffCode,
        staffName,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  };

  try {
    await attemptWrite();
  } catch (firstError) {
    try {
      await user.getIdToken(true);
      await attemptWrite();
    } catch (retryError) {
      handleFirestoreError(retryError ?? firstError, OperationType.WRITE, path);
    }
  }
}

export async function fetchWorkScheduleFromCloud(
  year: number = DEFAULT_SCHEDULE_YEAR,
  month: number = DEFAULT_SCHEDULE_MONTH
): Promise<CloudWorkScheduleResult | null> {
  const monthId = formatScheduleMonthId(year, month);
  const path = `work_schedules/${monthId}`;
  try {
    const snap = await getDoc(doc(db, 'work_schedules', monthId));
    if (!snap.exists()) return null;
    return parseCloudScheduleDoc(snap.data() as Record<string, unknown>);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export function subscribeWorkScheduleMonth(
  year: number,
  month: number,
  onData: (result: CloudWorkScheduleResult | null) => void,
  onError?: (error: unknown) => void
): () => void {
  const monthId = formatScheduleMonthId(year, month);
  const path = `work_schedules/${monthId}`;
  const ref = doc(db, 'work_schedules', monthId);
  return onSnapshot(
    ref,
    (snap) => {
      if (!snap.exists()) {
        onData(null);
        return;
      }
      onData(parseCloudScheduleDoc(snap.data() as Record<string, unknown>));
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, path);
      } catch (wrapped) {
        onError?.(wrapped);
      }
    }
  );
}

export async function saveWorkScheduleToCloud(params: {
  store: WorkScheduleStore;
  year?: number;
  month?: number;
  isLocked: boolean;
  updatedByCode?: string;
  updatedByName?: string;
  registrationOnly?: boolean;
  registrationPatch?: Record<string, ShiftCode>;
}): Promise<SaveScheduleCloudResult> {
  const user = auth.currentUser;

  const year = params.year ?? DEFAULT_SCHEDULE_YEAR;
  const month = params.month ?? DEFAULT_SCHEDULE_MONTH;
  const monthId = formatScheduleMonthId(year, month);
  const path = `work_schedules/${monthId}`;
  const scheduleRef = doc(db, 'work_schedules', monthId);

  const staff = sanitizeStaffList(params.store.staff);
  if (staff.length === 0) {
    return {
      synced: false,
      reason: 'error',
      errorMessage: 'Danh sách nhân viên không được để trống.',
    };
  }

  const shifts = sanitizeShiftMap(params.store.shifts);
  const registrations = sanitizeShiftMap(params.store.registrations);
  const updatedByCode = sanitizeStaffCode(params.updatedByCode || user?.email?.split('@')[0]);
  const actorUid = user && user.emailVerified ? user.uid : `staff_${updatedByCode}`;

  try {
    if (params.registrationOnly) {
      await runTransaction(db, async (tx) => {
        const existingSnap = await tx.get(scheduleRef);
        if (!existingSnap.exists()) {
          tx.set(scheduleRef, {
            monthId,
            year: Math.trunc(year),
            month: Math.trunc(month),
            staff,
            shifts,
            registrations,
            isLocked: Boolean(params.isLocked),
            updatedByCode,
            updatedByUid: actorUid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          return;
        }

        let mergedRegistrations = registrations;
        if (params.registrationPatch && Object.keys(params.registrationPatch).length > 0) {
          const existingData = existingSnap.data() as { registrations?: Record<string, unknown> };
          const cloudRegs = sanitizeShiftMap(existingData?.registrations || {});
          for (const [k, rawVal] of Object.entries(params.registrationPatch)) {
            const cleanKey = k.trim();
            if (!cleanKey) continue;
            const norm = normalizeShift(rawVal);
            if (norm) {
              cloudRegs[cleanKey] = norm;
            } else {
              delete cloudRegs[cleanKey];
            }
          }
          mergedRegistrations = sanitizeShiftMap(cloudRegs);
        }

        tx.update(scheduleRef, {
          registrations: mergedRegistrations,
          updatedByCode,
          updatedByUid: actorUid,
          updatedAt: serverTimestamp(),
        });
      });
    } else {
      const existingSnap = await getDoc(scheduleRef);
      if (!existingSnap.exists()) {
        await setDoc(scheduleRef, {
          monthId,
          year: Math.trunc(year),
          month: Math.trunc(month),
          staff,
          shifts,
          registrations,
          isLocked: Boolean(params.isLocked),
          updatedByCode,
          updatedByUid: actorUid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        await updateDoc(scheduleRef, {
          staff,
          shifts,
          registrations,
          isLocked: Boolean(params.isLocked),
          updatedByCode,
          updatedByUid: actorUid,
          updatedAt: serverTimestamp(),
        });
      }
    }

    return { synced: true };
  } catch (error) {
    const rawMsg = error instanceof Error ? error.message : String(error);
    try {
      handleFirestoreError(error, OperationType.WRITE, path);
    } catch {
      // Logged structured Firestore error details above
    }

    if (
      rawMsg.toLowerCase().includes('permission') ||
      rawMsg.toLowerCase().includes('missing or insufficient permissions')
    ) {
      return {
        synced: false,
        reason: 'permission-denied',
        errorMessage:
          'Chưa có quyền cập nhật lịch phân ca lên đám mây.',
      };
    }

    return {
      synced: false,
      reason: 'error',
      errorMessage: 'Không thể đồng bộ lên đám mây lúc này, dữ liệu đã lưu trên thiết bị.',
    };
  }
}

/**
 * Automatically deletes Work Schedule documents in Firestore (`work_schedules/{monthId}`)
 * and local cache that are at least `minMonthsAgo` calendar months older than `currentMonthId` (default: 2 months).
 * Checks a bounded 12-month lookback window so Firestore read usage stays minimal.
 */
export async function pruneExpiredCloudWorkSchedules(
  currentMonthId: string,
  minMonthsAgo = 2
): Promise<{ deletedCloudMonths: string[]; deletedLocalMonths: string[] }> {
  const deletedLocalMonths = pruneExpiredLocalWorkSchedules(currentMonthId, minMonthsAgo);
  const match = currentMonthId.match(/^(\d{4})-(0[1-9]|1[0-2])$/);
  if (!match) {
    return { deletedCloudMonths: [], deletedLocalMonths };
  }

  const curSerial = Number(match[1]) * 12 + (Number(match[2]) - 1);
  const candidateMonthIds: string[] = [];
  for (let offset = minMonthsAgo; offset < minMonthsAgo + 12; offset++) {
    const serial = curSerial - offset;
    const y = Math.floor(serial / 12);
    const m = (serial % 12) + 1;
    if (y < 2024) break;
    candidateMonthIds.push(formatScheduleMonthId(y, m));
  }

  const deletedCloudMonths: string[] = [];
  try {
    const snaps = await Promise.all(
      candidateMonthIds.map(async (monthId) => {
        try {
          const ref = doc(db, 'work_schedules', monthId);
          const snap = await getDoc(ref);
          return snap.exists() ? { monthId, ref } : null;
        } catch {
          return null;
        }
      })
    );

    for (const item of snaps) {
      if (!item) continue;
      try {
        await deleteDoc(item.ref);
        deletedCloudMonths.push(item.monthId);
      } catch (err) {
        const msg = err instanceof Error ? err.message.toLowerCase() : '';
        if (msg.includes('permission')) {
          // Non-admin Google account cannot delete cloud schedule docs; abort cleanly
          break;
        }
      }
    }
  } catch {
    // Preserve local state safely if offline or temporarily unreachable
  }

  return {
    deletedCloudMonths: deletedCloudMonths.sort((a, b) => b.localeCompare(a)),
    deletedLocalMonths,
  };
}
