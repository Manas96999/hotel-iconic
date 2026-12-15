import { readState, updateState } from '@/lib/appState';
import { currentBusinessDayStart } from '@/lib/businessDay';

export const SHIFT_STATE_KEY = 'active_shift_state';

export interface ActiveShiftState {
  active_shift_start: string | null;
  carry_forward_cash: number;
  last_closed_at: string | null;
  last_closed_report_id: string | null;
}

export const EMPTY_SHIFT_STATE: ActiveShiftState = {
  active_shift_start: null,
  carry_forward_cash: 0,
  last_closed_at: null,
  last_closed_report_id: null,
};

export async function readShiftState(): Promise<ActiveShiftState> {
  try {
    const row = await readState<ActiveShiftState>(SHIFT_STATE_KEY);
    if (row?.value) {
      return {
        active_shift_start: row.value.active_shift_start || null,
        carry_forward_cash: Math.max(0, Number(row.value.carry_forward_cash) || 0),
        last_closed_at: row.value.last_closed_at || null,
        last_closed_report_id: row.value.last_closed_report_id || null,
      };
    }
  } catch (error: any) {
    const message = String(error?.message || '');
    if (!message.includes('public.app_state') && !message.includes('app_state') && !message.includes('schema cache')) {
      throw error;
    }
  }
  return { ...EMPTY_SHIFT_STATE };
}

export async function saveShiftState(next: ActiveShiftState): Promise<void> {
  await updateState<ActiveShiftState, void>(
    SHIFT_STATE_KEY,
    () => ({ ...EMPTY_SHIFT_STATE }),
    (val) => {
      val.active_shift_start = next.active_shift_start;
      val.carry_forward_cash = Math.max(0, Number(next.carry_forward_cash) || 0);
      val.last_closed_at = next.last_closed_at;
      val.last_closed_report_id = next.last_closed_report_id;
    },
  );
}

/**
 * Effective start instant for "today": uses whichever is later between the business-day
 * clock start (e.g. 4 AM IST) and the latest manual Day-End cutoff (`active_shift_start`).
 */
export function resolveEffectiveShiftStart(
  dayStartHour: number,
  shiftState?: ActiveShiftState | null,
  now = new Date(),
): Date {
  const bizStart = currentBusinessDayStart(dayStartHour, now);
  if (shiftState?.active_shift_start) {
    const cutoff = new Date(shiftState.active_shift_start);
    if (Number.isFinite(cutoff.getTime()) && cutoff.getTime() > bizStart.getTime()) {
      return cutoff;
    }
  }
  return bizStart;
}
