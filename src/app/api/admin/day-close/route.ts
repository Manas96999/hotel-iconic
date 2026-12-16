import { fetchAllRows } from '@/lib/paged';
import { NextResponse } from 'next/server';
import { readState, updateState } from '@/lib/appState';
import { getSupabaseAdmin } from '@/lib/serverSupabase';
import { isStaffAuthorized } from '@/lib/staffAuth';
import { isOwnerAuthorized } from '@/lib/ownerAuth';
import { loadBilling } from '@/lib/billingServer';
import { businessDate, businessDayRange } from '@/lib/businessDay';
import { consolidateOrders, ConsolidatedBill } from '@/lib/orderConsolidation';
import { readAllExpenses, summarizeExpenses } from '@/lib/expensesServer';
import { readShiftState, saveShiftState } from '@/lib/shiftState';


const REPORTS_KEY = 'day_close_reports';
const DRAFTS_KEY = 'day_close_drafts';
const DRAFT_ORDER_CATEGORIES = ['success', 'cancelled', 'complimentary', 'sales_return', 'online', 'advance_invoice', 'advance_memo'];

const safeAmount = (value: unknown) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.max(0, parsed) : 0;
};

function cleanDraft(body: any, date: string) {
  const rawSummary = body.order_summary && typeof body.order_summary === 'object' ? body.order_summary : {};
  const order_summary = Object.fromEntries(DRAFT_ORDER_CATEGORIES.map(key => [key, {
    amount: safeAmount(rawSummary[key]?.amount),
    count: Math.floor(safeAmount(rawSummary[key]?.count)),
  }]));
  const rawDenominations = body.denominations && typeof body.denominations === 'object' ? body.denominations : {};
  const denominations = Object.fromEntries(['500', '200', '100', '50', '20', '10', 'coins'].map(key => [key,
    Math.floor(safeAmount(rawDenominations[key])),
  ]));

  return {
    id: `DRAFT-${date.replace(/-/g, '')}`,
    date,
    updated_at: new Date().toISOString(),
    manual_entry: body.manual_entry === true,
    previous_day_balance: safeAmount(body.previous_day_balance ?? body.opening_float),
    cash_expense: safeAmount(body.cash_expense ?? body.cash_drops),
    cash_withdrawal: safeAmount(body.cash_withdrawal),
    cash_top_up: safeAmount(body.cash_top_up),
    cash_sales_return: safeAmount(body.cash_sales_return),
    system_cash: safeAmount(body.system_cash),
    system_upi: safeAmount(body.system_upi),
    system_other: safeAmount(body.system_other),
    gross_sales: safeAmount(body.gross_sales),
    net_sales: safeAmount(body.net_sales),
    total_tax: safeAmount(body.total_tax),
    service_charge: safeAmount(body.service_charge),
    total_bills: Math.floor(safeAmount(body.total_bills)),
    final_card_total: safeAmount(body.final_card_total),
    physical_cash: safeAmount(body.physical_cash),
    denominations,
    cash_count_mode: body.cash_count_mode === 'manual' ? 'manual' : 'denominations',
    notes: String(body.notes || '').trim().slice(0, 2000),
    order_summary,
    payment_details: {
      cash: safeAmount(body.system_cash),
      upi: safeAmount(body.system_upi),
      card: safeAmount(body.final_card_total),
      other: safeAmount(body.system_other),
    },
  };
}

async function loadReports(): Promise<DayCloseReport[]> {
  const sb = getSupabaseAdmin();
  const rows = await fetchAllRows(() => sb
    .from('orders')
    .select('id, items, created_at')
    .eq('status', 'daily_collection')
    .order('created_at', { ascending: false })
    .order('id', { ascending: false }));

  const reports: DayCloseReport[] = [];
  for (const row of rows) {
    try {
      const items = typeof row.items === 'string' ? JSON.parse(row.items) : row.items;
      const report = Array.isArray(items)
        ? items.find((i: any) => i?.id === 'DAY_CLOSE_REPORT')?.report
        : null;
      if (report?.date) reports.push(report);
    } catch {}
  }

  try {
    const state = await readState<{ list: DayCloseReport[] }>(REPORTS_KEY);
    if (state && Array.isArray(state.value.list)) {
      const ids = new Set(reports.map(r => r.id));
      for (const report of state.value.list) {
        if (!ids.has(report.id)) reports.push(report);
      }
    }
  } catch (error: any) {
    const message = String(error?.message || '');
    if (!message.includes('public.app_state') && !message.includes('app_state') && !message.includes('schema cache')) {
      throw error;
    }
  }

  return reports.sort((a, b) => String(b.closed_at || b.date).localeCompare(String(a.closed_at || a.date)));
}

async function saveStoredReport(reportDate: string, report: DayCloseReport, replaceReportId?: string) {
  const sb = getSupabaseAdmin();
  if (replaceReportId) {
    const rows = await fetchAllRows(() => sb
      .from('orders')
      .select('id, items')
      .eq('status', 'daily_collection')
      .order('id', { ascending: true }));

    const idsToDelete: number[] = [];
    for (const row of rows) {
      try {
        const items = typeof row.items === 'string' ? JSON.parse(row.items) : row.items;
        const stored = Array.isArray(items)
          ? items.find((i: any) => i?.id === 'DAY_CLOSE_REPORT')?.report
          : null;
        if (stored?.id === replaceReportId) idsToDelete.push(Number(row.id));
      } catch {}
    }

    if (idsToDelete.length > 0) {
      const { error } = await sb.from('orders').delete().in('id', idsToDelete);
      if (error) throw error;
    }
  }

  const { error: insertError } = await sb.from('orders').insert({
    table_number: 'DAILY-COLLECTION',
    status: 'daily_collection',
    items: JSON.stringify([{ id: 'DAY_CLOSE_REPORT', report }]),
    total_amount: 0,
    order_number: `Z-${reportDate.replace(/-/g, '')}`,
  });
  if (insertError) throw insertError;
}

export interface DayCloseReport {
  id: string;
  date: string; // YYYY-MM-DD
  shift_start: string;
  closed_at: string;
  closed_by: string;
  opening_float: number;
  previous_day_balance: number;
  cash_expense: number;
  cash_withdrawal: number;
  cash_top_up: number;
  cash_sales_return: number;
  system_cash: number;
  system_upi: number;
  system_other: number;
  gross_sales: number;
  net_sales: number;
  total_tax: number;
  service_charge: number;
  total_bills: number;
  cash_drops: number;
  expected_cash: number;
  final_cash_balance: number;
  final_card_total: number;
  physical_cash: number;
  variance: number;
  status: 'BALANCED' | 'OVERAGE' | 'SHORTAGE';
  denominations: {
    '500': number;
    '200': number;
    '100': number;
    '50': number;
    '20': number;
    '10': number;
    'coins': number;
  };
  notes?: string;
  manual_entry?: boolean;
  order_summary?: {
    success: { count: number; amount: number };
    cancelled: { count: number; amount: number };
    complimentary: { count: number; amount: number };
    sales_return: { count: number; amount: number };
    online: { count: number; amount: number };
    advance_invoice: { count: number; amount: number };
    advance_memo: { count: number; amount: number };
  };
  payment_details?: {
    cash: number;
    upi: number;
    card: number;
    other: number;
  };
}

// Business day = India Standard Time (Vercel servers run in UTC, so never use server-local dates)
const IST_MS = 5.5 * 3600 * 1000;
function toLocalDateString(d: Date): string {
  const ist = new Date(d.getTime() + IST_MS);
  const year = ist.getUTCFullYear();
  const month = String(ist.getUTCMonth() + 1).padStart(2, '0');
  const day = String(ist.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export async function GET(req: Request) {
  try {
    const authorized = (await isStaffAuthorized(req)) || (await isOwnerAuthorized(req));
    if (!authorized) {
      return NextResponse.json({ success: false, message: 'Unauthorized access' }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const dayStartHour = (await loadBilling()).dayStartHour;
    const todayBizDate = businessDate(new Date(), dayStartHour);
    const dateParam = searchParams.get('date') || todayBizDate;
    const requestedReportId = searchParams.get('reportId') || '';

    const shiftState = await readShiftState();
    const { start: bizStartObj, end: endObj } = businessDayRange(dateParam, dayStartHour);
    const shiftCutoff =
      dateParam === todayBizDate && !requestedReportId && shiftState.active_shift_start
        ? new Date(shiftState.active_shift_start)
        : null;
    const startObj =
      shiftCutoff && Number.isFinite(shiftCutoff.getTime())
        ? shiftCutoff
        : bizStartObj;
    const isFreshPostDayEndShift = Boolean(
      dateParam === todayBizDate && !requestedReportId && shiftState.active_shift_start && startObj.getTime() === shiftCutoff?.getTime(),
    );

    // Fetch window with buffer for orders placed right before midnight
    const fetchStart = new Date(Math.min(bizStartObj.getTime(), startObj.getTime()) - 24 * 60 * 60 * 1000);

    let rawOrders: any[] = [];
    let ordersError: any = null;
    try {
      const sb = getSupabaseAdmin();
      const [windowOrders, paidOrders] = await Promise.all([
        fetchAllRows(() => sb.from('orders')
          .select('*')
          .gte('created_at', fetchStart.toISOString())
          .lte('created_at', endObj.toISOString())
          .order('created_at', { ascending: false })
          .order('id', { ascending: false })),
        fetchAllRows(() => sb.from('orders')
          .select('*')
          .eq('status', 'paid')
          .order('created_at', { ascending: false })
          .order('id', { ascending: false })),
      ]);
      const orderIds = new Set(windowOrders.map((order: any) => String(order.id)));
      rawOrders = [...windowOrders, ...paidOrders.filter((order: any) => !orderIds.has(String(order.id)))];
    } catch (e) { ordersError = e; }

    // Anything still open (unpaid tables, forgotten tickets) is NOT in these sales: warn so money isn't missed
    let openOrders = 0;
    try {
      const { count } = await getSupabaseAdmin().from('orders').select('id', { count: 'exact', head: true })
        .in('status', ['received', 'pending', 'preparing', 'ready', 'served', 'billing']);
      openOrders = count || 0;
    } catch {}

    if (ordersError) {
      // Never produce a Z-report from incomplete data
      console.error('day-close orders fetch failed:', ordersError);
      return NextResponse.json({ success: false, message: 'Could not load orders from the database. Try again.' }, { status: 503 });
    }
    const combinedRawOrders = [...(rawOrders || [])];
    const completedRows = combinedRawOrders.filter(o => o.status === 'completed' || o.status === 'paid');
    const isInBusinessWindow = (row: any) => {
      const createdAt = new Date(row.created_at).getTime();
      return Number.isFinite(createdAt) && createdAt >= startObj.getTime() && createdAt <= endObj.getTime();
    };
    const dayRawOrders = combinedRawOrders.filter(isInBusinessWindow);
    const cancelledRows = dayRawOrders.filter(o => ['rejected', 'archived'].includes(o.status));

    const consolidatedBills = consolidateOrders(completedRows);

    // Filter bills belonging to this specific local day / active shift (strictly after Day-End cutoff if active)
    const dayBills = consolidatedBills.filter(b => {
      const time = new Date(b.settled_at || b.created_at);
      return isFreshPostDayEndShift
        ? time > startObj && time <= endObj
        : time >= startObj && time <= endObj;
    });
    const dayBillOrderIds = new Set(dayBills.flatMap(b => b.order_ids.map(id => String(id))));
    const dayCompletedRows = completedRows.filter(row => dayBillOrderIds.has(String(row.id)));

    let grossSales = 0;
    let netSales = 0;
    let totalTax = 0;
    let serviceCharge = 0;
    let systemCash = 0;
    let systemUpi = 0;
    let systemOther = 0;

    dayBills.forEach(b => {
      grossSales += b.grand_total;
      netSales += Math.max(0, b.subtotal - (b.discount || 0));
      totalTax += b.gst;
      serviceCharge += (b.service_charge || 0);

      if (b.payment_method === 'CASH') {
        systemCash += b.grand_total;
      } else if (b.payment_method === 'UPI') {
        systemUpi += b.grand_total;
      } else if (b.payment_method === 'SPLIT') {
        const cashPart = typeof b.split_cash === 'number' ? b.split_cash : Math.round(b.grand_total / 2);
        const upiPart = typeof b.split_upi === 'number' ? b.split_upi : (b.grand_total - cashPart);
        systemCash += cashPart;
        systemUpi += upiPart;
      } else {
        systemOther += b.grand_total;
      }
    });

    const parseItems = (row: any): any[] => {
      try {
        const parsed = typeof row.items === 'string' ? JSON.parse(row.items) : row.items;
        return Array.isArray(parsed) ? parsed : [];
      } catch {
        return [];
      }
    };
    const rowAmount = (row: any) => Number(row.total_amount || 0);
    const hasMeta = (row: any, id: string) => parseItems(row).some((i: any) => i?.id === id);
    const summaryRow = (rows: any[]) => ({
      count: rows.length,
      amount: rows.reduce((sum, row) => sum + rowAmount(row), 0),
    });
    const complimentaryRows = dayCompletedRows.filter(row =>
      hasMeta(row, 'COMPLIMENTARY') ||
      parseItems(row).some((i: any) => i?.id === 'SETTLEMENT_INFO' && i?.payment_method === 'COMPLIMENTARY'));
    const salesReturnRows = dayRawOrders.filter(row =>
      row.status === 'sales_return' || hasMeta(row, 'SALES_RETURN'));
    const onlineRows = dayCompletedRows.filter(row =>
      /^(swiggy|zomato)/i.test(String(row.table_number || '')) ||
      parseItems(row).some((i: any) =>
        i?.id === 'SETTLEMENT_INFO' && ['SWIGGY', 'ZOMATO'].includes(String(i.payment_method || '').toUpperCase())));
    const advanceInvoiceRows = dayRawOrders.filter(row =>
      row.status === 'advance_invoice' || hasMeta(row, 'ADVANCE_INVOICE'));
    const advanceMemoRows = dayRawOrders.filter(row =>
      row.status === 'advance_memo' || hasMeta(row, 'ADVANCE_MEMO'));

    const orderSummary = {
      success: { count: dayBills.length, amount: grossSales },
      cancelled: summaryRow(cancelledRows),
      complimentary: summaryRow(complimentaryRows),
      sales_return: summaryRow(salesReturnRows),
      online: summaryRow(onlineRows),
      advance_invoice: summaryRow(advanceInvoiceRows),
      advance_memo: summaryRow(advanceMemoRows),
    };
    const paymentDetails = {
      cash: systemCash,
      upi: systemUpi,
      card: systemUpi,
      other: systemOther,
    };
    const detailRows = (rows: any[]) => rows.map(row => {
      const items = parseItems(row);
      const settlement = items.find((item: any) => item?.id === 'SETTLEMENT_INFO');
      return {
        id: row.id,
        order_number: row.order_number || row.id,
        table_number: row.table_number || '',
        created_at: row.created_at,
        status: row.status,
        total_amount: Number(row.total_amount || 0),
        payment_method: settlement?.payment_method || '',
      };
    });
    const orderDetails = {
      success: dayBills.map(bill => ({
        id: bill.id,
        order_number: bill.order_ids.join(', '),
        table_number: bill.table_number,
        created_at: bill.settled_at || bill.created_at,
        status: 'completed',
        total_amount: bill.grand_total,
        payment_method: bill.payment_method,
      })),
      cancelled: detailRows(cancelledRows),
      complimentary: detailRows(complimentaryRows),
      sales_return: detailRows(salesReturnRows),
      online: detailRows(onlineRows),
      advance_invoice: detailRows(advanceInvoiceRows),
      advance_memo: detailRows(advanceMemoRows),
    };

    // Check existing stored reports
    const allReports = await loadReports();

    const closedReport = requestedReportId
      ? allReports.find(r => r.id === requestedReportId) || null
      : isFreshPostDayEndShift
        ? null
        : allReports.find(r => r.date === dateParam) || null;
    const previousReport = (
      isFreshPostDayEndShift
        ? allReports
        : allReports.filter(r => r.date < dateParam && r.id !== closedReport?.id)
    ).sort((a, b) => String(b.closed_at || b.date).localeCompare(String(a.closed_at || a.date)))[0] || null;
    const carryForwardCash = isFreshPostDayEndShift
      ? shiftState.carry_forward_cash
      : Number(previousReport?.expected_cash ?? previousReport?.final_cash_balance ?? 0);

    let draft: any = null;
    try {
      const draftState = await readState<{ drafts: Record<string, any> }>(DRAFTS_KEY);
      draft = draftState?.value?.drafts?.[dateParam] || null;
    } catch (error: any) {
      const message = String(error?.message || '');
      if (!message.includes('public.app_state') && !message.includes('app_state') && !message.includes('schema cache')) throw error;
    }

    const allExpenses = await readAllExpenses();
    const dateExpenses = allExpenses.filter((e) => {
      if (e.date !== dateParam) return false;
      if (isFreshPostDayEndShift && shiftCutoff) {
        return new Date(e.created_at).getTime() > shiftCutoff.getTime();
      }
      return true;
    });
    const expenseSummary = summarizeExpenses(dateExpenses);

    return NextResponse.json({
      success: true,
      date: dateParam,
      isFreshPostDayEndShift,
      shiftState,
      carryForwardCash,
      businessWindow: {
        date: dateParam,
        dayStartHour,
        start: startObj.toISOString(),
        end: endObj.toISOString(),
      },
      openOrders,
      liveStats: {
        totalBills: dayBills.length,
        grossSales,
        netSales,
        totalTax,
        serviceCharge,
        systemCash,
        systemUpi,
        systemOther,
        orderSummary,
        orderDetails,
        paymentDetails,
        defaultFloat: 0,
        loggedCashExpense: expenseSummary.cashExpense,
        loggedCashWithdrawal: expenseSummary.cashWithdrawal,
        loggedUpiExpense: expenseSummary.upiExpense,
        loggedUpiWithdrawal: expenseSummary.upiWithdrawal,
      },
      closedReport,
      draft,
      previousReport,
      allReports
    });
  } catch (err: any) {
    return NextResponse.json({ success: false, message: err.message }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const authorized = (await isStaffAuthorized(req)) || (await isOwnerAuthorized(req));
    if (!authorized) {
      return NextResponse.json({ success: false, message: 'Unauthorized staff access' }, { status: 401 });
    }

    const body = await req.json();
    if (body?.action === 'save_draft') {
      const draftDate = String(body.date || '');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(draftDate) || Number.isNaN(Date.parse(`${draftDate}T00:00:00Z`))) {
        return NextResponse.json({ success: false, message: 'A valid business date is required to save this draft.' }, { status: 400 });
      }
      const draft = cleanDraft(body, draftDate);
      await updateState<{ drafts: Record<string, any> }, void>(DRAFTS_KEY, () => ({ drafts: {} }), (state) => {
        if (!state.drafts || typeof state.drafts !== 'object') state.drafts = {};
        state.drafts[draftDate] = draft;
      });
      return NextResponse.json({ success: true, message: 'Daily collection draft saved.', draft });
    }

    const {
      date,
      shift_start,
      closed_by = 'Cashier Desk',
      opening_float = 2000,
      previous_day_balance,
      cash_expense,
      cash_withdrawal = 0,
      cash_top_up = 0,
      cash_sales_return = 0,
      system_cash = 0,
      system_upi = 0,
      system_other = 0,
      gross_sales = 0,
      net_sales = 0,
      total_tax = 0,
      service_charge = 0,
      total_bills = 0,
      cash_drops = 0,
      final_card_total,
      order_summary = {},
      payment_details = {},
      physical_cash = 0,
      denominations = {
        '500': 0,
        '200': 0,
        '100': 0,
        '50': 0,
        '20': 0,
        '10': 0,
        'coins': 0
      },
      notes = '',
      manual_entry = false,
      update_report_id,
      start_fresh_day = true,
    } = body;

    const billingCfg = await loadBilling();
    const todayBizDate = businessDate(new Date(), billingCfg.dayStartHour);
    const reportDate = date || todayBizDate;
    const currentShift = await readShiftState();
    const previousBalance = Number(previous_day_balance ?? opening_float);
    const expense = Number(cash_expense ?? cash_drops);
    const expected_cash =
      previousBalance +
      Number(system_cash) +
      Number(cash_top_up) -
      expense -
      Number(cash_withdrawal) -
      Number(cash_sales_return);
    const variance = Number(physical_cash) - expected_cash;

    let status: 'BALANCED' | 'OVERAGE' | 'SHORTAGE' = 'BALANCED';
    if (variance > 0) status = 'OVERAGE';
    else if (variance < 0) status = 'SHORTAGE';

    const closedAtIso = new Date().toISOString();
    const newReport: DayCloseReport = {
      id: update_report_id || `Z-${reportDate.replace(/-/g, '')}-${Math.floor(1000 + Math.random() * 9000)}`,
      date: reportDate,
      shift_start: shift_start || currentShift.active_shift_start || businessDayRange(reportDate, billingCfg.dayStartHour).start.toISOString(),
      closed_at: closedAtIso,
      closed_by,
      opening_float: Number(opening_float),
      previous_day_balance: previousBalance,
      cash_expense: expense,
      cash_withdrawal: Number(cash_withdrawal),
      cash_top_up: Number(cash_top_up),
      cash_sales_return: Number(cash_sales_return),
      system_cash: Number(system_cash),
      system_upi: Number(system_upi),
      system_other: Number(system_other),
      gross_sales: Number(gross_sales),
      net_sales: Number(net_sales),
      total_tax: Number(total_tax),
      service_charge: Number(service_charge),
      total_bills: Number(total_bills),
      cash_drops: Number(cash_drops),
      expected_cash,
      final_cash_balance: expected_cash,
      final_card_total: Number(final_card_total ?? system_upi),
      physical_cash: Number(physical_cash),
      variance,
      status,
      denominations,
      notes: String(notes || '').trim(),
      manual_entry: Boolean(manual_entry),
      order_summary,
      payment_details,
    };

    // Persist atomically (compare-and-swap). A Z-report is a financial record: if this fails we say so.
    await saveStoredReport(reportDate, newReport, update_report_id ? String(update_report_id) : undefined);

    try {
      await updateState<{ list: DayCloseReport[] }, void>(REPORTS_KEY, () => ({ list: [] }), (v) => {
        if (!Array.isArray(v.list)) v.list = [];
        const existingIndex = update_report_id ? v.list.findIndex(r => r.id === update_report_id) : -1;
        if (existingIndex >= 0) v.list[existingIndex] = newReport;
        else v.list.unshift(newReport);
      });
    } catch (error: any) {
      const message = String(error?.message || '');
      if (!message.includes('public.app_state') && !message.includes('app_state') && !message.includes('schema cache')) {
        throw error;
      }
    }

    try {
      await updateState<{ drafts: Record<string, any> }, void>(DRAFTS_KEY, () => ({ drafts: {} }), (state) => {
        if (state.drafts && typeof state.drafts === 'object') delete state.drafts[reportDate];
      });
    } catch (error) {
      console.warn('[day-close] finalized report saved but draft cleanup failed:', (error as Error)?.message);
    }

    // Whenever Day End is finalized for the current/latest business day, start a fresh ₹0 day
    // immediately from this closing timestamp and carry forward Expected Cash in Drawer.
    let nextShiftState = currentShift;
    if (start_fresh_day !== false && (!update_report_id || reportDate >= todayBizDate)) {
      nextShiftState = {
        active_shift_start: closedAtIso,
        carry_forward_cash: Math.max(0, expected_cash),
        last_closed_at: closedAtIso,
        last_closed_report_id: newReport.id,
      };
      await saveShiftState(nextShiftState);
    }

    return NextResponse.json({
      success: true,
      message: 'Day closed and fresh shift started successfully',
      report: newReport,
      shiftState: nextShiftState,
    });
  } catch (err: any) {
    return NextResponse.json({ success: false, message: err.message }, { status: 500 });
  }
}
