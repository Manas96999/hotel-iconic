// Daily sequential bill serial numbers (1, 2, 3...), resetting to 1 on every new business day or shift.
// Allocation is idempotent per bill: the same set of order ids always gets the same number,
// so printing a receipt twice (or printing then settling) never burns a new number.
import { updateState } from '@/lib/appState';
import { businessDate } from '@/lib/businessDay';
import { loadBilling } from '@/lib/billingServer';
import { readShiftState } from '@/lib/shiftState';

const KEY = 'invoice_counter';
type State = { dayKey?: string; fy?: string; seq: number; map: Record<string, string> };

async function currentBillDayKey(): Promise<string> {
  const [billing, shift] = await Promise.all([
    loadBilling().catch(() => ({ dayStartHour: 4 })),
    readShiftState().catch(() => ({ active_shift_start: null })),
  ]);
  const bizDate = businessDate(new Date(), billing.dayStartHour);
  return `${bizDate}|${shift.active_shift_start || ''}`;
}

export async function allocateInvoiceNo(orderIds: number[]): Promise<string> {
  const ids = Array.from(new Set(orderIds)).sort((a, b) => a - b);
  const key = ids.join(',');
  const dayKey = await currentBillDayKey();
  return updateState<State, string>(KEY, () => ({ dayKey, seq: 0, map: {} }), (st) => {
    if (st.dayKey !== dayKey) {
      st.dayKey = dayKey;
      st.seq = 0;
      st.map = {};
    }
    if (st.map[key]) return st.map[key];
    st.seq += 1;
    const no = String(st.seq);
    st.map[key] = no;
    const keys = Object.keys(st.map);
    if (keys.length > 800) for (const k of keys.slice(0, keys.length - 800)) delete st.map[k];
    return no;
  });
}
