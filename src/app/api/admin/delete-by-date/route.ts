import { NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/serverSupabase';
import { isOwnerAuthorized } from '@/lib/ownerAuth';
import { loadBilling } from '@/lib/billingServer';
import { businessDate, businessDayRange } from '@/lib/businessDay';
import { updateState } from '@/lib/appState';
import { EXPENSES_KEY, type DailyExpenseEntry } from '@/lib/expensesServer';
import type { AuditEntry } from '@/lib/audit';

const CONFIRMATION = 'DELETE_BY_DATE';
const ACTIVE_STATUSES = ['received', 'preparing', 'billing', 'awaiting_approval'];

function isValidDateStr(s: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));
}

export async function POST(req: Request) {
  try {
    if (!(await isOwnerAuthorized(req))) {
      return NextResponse.json({ success: false, error: 'Owner authorization required' }, { status: 403 });
    }

    const body = await req.json().catch(() => ({}));
    const startDate = String(body.startDate || '').trim();
    const endDate = String(body.endDate || startDate).trim();

    if (body.confirm !== CONFIRMATION) {
      return NextResponse.json({ success: false, error: `Confirmation must be "${CONFIRMATION}"` }, { status: 400 });
    }
    if (!isValidDateStr(startDate) || !isValidDateStr(endDate) || startDate > endDate) {
      return NextResponse.json({ success: false, error: 'Valid startDate and endDate (YYYY-MM-DD) are required.' }, { status: 400 });
    }

    const billing = await loadBilling();
    const dayStartHour = billing.dayStartHour;
    const rangeStart = businessDayRange(startDate, dayStartHour).start;
    const rangeEnd = businessDayRange(endDate, dayStartHour).end;

    const sb = getSupabaseAdmin();

    // Delete only non-active orders (paid / cancelled / completed) inside the selected business-day window.
    // Never touch live running table orders or invoice_counter.
    const { data: deletedOrders, error: ordersErr } = await sb
      .from('orders')
      .delete()
      .gte('created_at', rangeStart.toISOString())
      .lte('created_at', rangeEnd.toISOString())
      .not('status', 'in', `(${ACTIVE_STATUSES.map(s => `"${s}"`).join(',')})`)
      .select('id');

    if (ordersErr) throw ordersErr;

    // Clean matching daily_expenses for the deleted business dates
    let removedExpenses = 0;
    try {
      await updateState<{ list: DailyExpenseEntry[] }, void>(EXPENSES_KEY, () => ({ list: [] }), (st) => {
        if (!Array.isArray(st.list)) return;
        const before = st.list.length;
        st.list = st.list.filter((e) => !e?.date || e.date < startDate || e.date > endDate);
        removedExpenses = before - st.list.length;
      });
    } catch { /* non-fatal */ }

    // Clean matching day_close_reports for the deleted business dates
    let removedReports = 0;
    try {
      await updateState<{ list: any[] }, void>('day_close_reports', () => ({ list: [] }), (st) => {
        if (!Array.isArray(st.list)) return;
        const before = st.list.length;
        st.list = st.list.filter((r) => !r?.date || r.date < startDate || r.date > endDate);
        removedReports = before - st.list.length;
      });
    } catch { /* non-fatal */ }

    // Clean matching audit_log entries in the deleted date range and do NOT write any delete log entry
    try {
      await updateState<{ list: AuditEntry[] }, void>('audit_log', () => ({ list: [] }), (st) => {
        if (!Array.isArray(st.list)) return;
        st.list = st.list.filter((entry) => {
          if (!entry?.at) return true;
          const d = new Date(entry.at);
          if (Number.isNaN(d.getTime())) return true;
          const biz = businessDate(d, dayStartHour);
          return biz < startDate || biz > endDate;
        });
      });
    } catch { /* non-fatal */ }

    return NextResponse.json({
      success: true,
      deletedOrders: Array.isArray(deletedOrders) ? deletedOrders.length : 0,
      removedExpenses,
      removedReports,
      startDate,
      endDate,
    });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error?.message || 'Failed to delete data by date' },
      { status: 500 }
    );
  }
}
