import { NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/serverSupabase';
import { isStaffAuthorized } from '@/lib/staffAuth';
import { isOwnerAuthorized, isPosAuthorized } from '@/lib/ownerAuth';
import { loadBilling } from '@/lib/billingServer';
import { acAmount } from '@/lib/billing';
import { broadcastPing } from '@/lib/live';

type DueMeta = {
  id: 'DUE_PAYMENT';
  name: string;
  phone: string;
  amount: number;
  total_amount?: number;
  paid_amount?: number;
  subtotal?: number;
  discount?: number;
  gst?: number;
  service_charge?: number;
  ac_charge?: number;
  due_id?: string;
  payments?: Array<{ amount: number; method: string; created_at: string }>;
  paid_on?: string;
  table: string;
  created_at: string;
};

function errorResponse(error: any, status = 500) {
  return NextResponse.json(
    {
      success: false,
      error: error?.message || 'Due payment request failed',
      details: error?.details ?? null,
      code: error?.code ?? null,
    },
    { status },
  );
}

function parseItems(raw: unknown): any[] {
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function dueMetaFrom(items: any[]): DueMeta | null {
  const meta = items.find(i => i?.id === 'DUE_PAYMENT');
  if (!meta) return null;
  const amount = Number(meta.amount);
  if (!Number.isFinite(amount) || amount < 0) return null;
  return {
    id: 'DUE_PAYMENT',
    due_id: String(meta.due_id || ''),
    name: String(meta.name || '').trim(),
    phone: String(meta.phone || '').trim(),
    amount,
    total_amount: Number(meta.total_amount || amount),
    paid_amount: Number(meta.paid_amount || 0),
    subtotal: Number(meta.subtotal || 0),
    discount: Number(meta.discount || 0),
    gst: Number(meta.gst || 0),
    service_charge: Number(meta.service_charge || 0),
    ac_charge: Number(meta.ac_charge || 0),
    payments: Array.isArray(meta.payments) ? meta.payments : [],
    paid_on: String(meta.paid_on || ''),
    table: String(meta.table || '').trim(),
    created_at: String(meta.created_at || ''),
  };
}

export async function GET(req: Request) {
  try {
    if (!(await isOwnerAuthorized(req))) {
      return errorResponse(new Error('Owner authorization required'), 403);
    }

    const sb = getSupabaseAdmin();
    const { data, error } = await sb.from('orders')
      .select('id, table_number, items, total_amount, created_at, status')
      .in('status', ['due', 'paid'])
      .order('created_at', { ascending: false });
    if (error) throw error;
    const dueRows = (data || []).filter((row: any) => dueMetaFrom(parseItems(row.items)));

    const dueIdByTable = new Map<string, string>();
    for (const row of dueRows) {
      const meta = dueMetaFrom(parseItems(row.items));
      const table = meta?.table || String(row.table_number || '');
      if (meta?.due_id && table) dueIdByTable.set(table, meta.due_id);
    }

    const grouped = new Map<string, any>();
    for (const row of dueRows) {
      const items = parseItems(row.items);
      const meta = dueMetaFrom(items);
      const table = meta?.table || String(row.table_number || '');
      const key = meta?.due_id || dueIdByTable.get(table) || table || `order-${row.id}`;
      const current = grouped.get(key);
      const ids = current?.order_ids || [];
      ids.push(row.id);

      if (!current) {
        grouped.set(key, {
          id: key,
          name: meta?.name || '',
          phone: meta?.phone || '',
          amount: meta?.amount ?? Number(row.total_amount || 0),
          total_amount: meta?.total_amount || meta?.amount || Number(row.total_amount || 0),
          paid_amount: meta?.paid_amount || 0,
          payments: meta?.payments || [],
          table,
          created_at: meta?.created_at || row.created_at,
          paid_on: meta?.paid_on || meta?.payments?.at(-1)?.created_at || null,
          status: row.status,
          cleared: Number(meta?.amount ?? 0) <= 0 || row.status === 'paid',
          order_ids: ids,
        });
      } else {
        current.order_ids = ids;
        current.cleared = current.cleared && (Number(meta?.amount ?? 0) <= 0 || row.status === 'paid');
        if (!current.paid_on && meta?.paid_on) current.paid_on = meta.paid_on;
      }
    }

    const all = Array.from(grouped.values());
    return NextResponse.json({ success: true, dues: all.filter(due => !due.cleared), cleared: all.filter(due => due.cleared) });
  } catch (error: any) {
    console.error('Due payments GET failed:', error);
    return errorResponse(error);
  }
}

export async function POST(req: Request) {
  try {
    const authorized = (await isStaffAuthorized(req)) || (await isOwnerAuthorized(req)) || (await isPosAuthorized(req));
    if (!authorized) return errorResponse(new Error('Staff authorization required'), 403);

    const body = await req.json().catch(() => ({}));
    const action = String(body.action || 'create');
    const sb = getSupabaseAdmin();

    if (action === 'mark-paid') {
      if (!(await isOwnerAuthorized(req))) {
        return errorResponse(new Error('Owner authorization required'), 403);
      }
      const ids = Array.isArray(body.order_ids)
        ? body.order_ids.map((id: any) => Number(id)).filter((id: number) => Number.isFinite(id) && id > 0)
        : [];
      if (ids.length === 0) return errorResponse(new Error('Valid due order IDs required'), 400);
      const paymentMethod = String(body.payment_method || '').toUpperCase();
      if (!['CASH', 'UPI'].includes(paymentMethod)) return errorResponse(new Error('Choose whether the due was paid by Cash or UPI'), 400);
      const { data: rows, error: loadError } = await sb.from('orders').select('id, items, status').in('id', ids);
      if (loadError) throw loadError;
      const rowsWithDue = (rows || []).filter((row: any) => dueMetaFrom(parseItems(row.items)));
      if (rowsWithDue.length !== ids.length || rowsWithDue.some((row: any) => row.status !== 'due')) {
        return errorResponse(new Error('These due orders are no longer open. Refresh the list and try again.'), 409);
      }
      const firstMeta = dueMetaFrom(parseItems(rowsWithDue[0].items));
      if (!firstMeta || firstMeta.amount <= 0) return errorResponse(new Error('This due is already cleared'), 409);
      const remaining = firstMeta.amount;
      const paidOn = new Date().toISOString();
      const payments = [...(firstMeta.payments || []), { amount: remaining, method: paymentMethod, created_at: paidOn }];
      const paidAmount = payments.reduce((sum, payment) => sum + Math.max(0, Number(payment.amount) || 0), 0);
      const cashPaid = payments.filter(payment => payment.method === 'CASH').reduce((sum, payment) => sum + Number(payment.amount || 0), 0);
      const upiPaid = payments.filter(payment => payment.method === 'UPI').reduce((sum, payment) => sum + Number(payment.amount || 0), 0);
      const resolvedMethod = cashPaid > 0 && upiPaid > 0 ? 'SPLIT' : upiPaid > 0 ? 'UPI' : 'CASH';
      const settlementInfo = {
        id: 'SETTLEMENT_INFO',
        bill_session_id: `DUE_${firstMeta.due_id || ids.join('_')}`,
        settled_at: paidOn,
        payment_method: resolvedMethod,
        subtotal: Number(firstMeta.subtotal || 0),
        discount: Number(firstMeta.discount || 0),
        gst: Number(firstMeta.gst || 0),
        service_charge: Number(firstMeta.service_charge || 0),
        ac_charge: Number(firstMeta.ac_charge || 0),
        grand_total: Number(firstMeta.total_amount || paidAmount),
        ...(resolvedMethod === 'SPLIT' ? { split_cash: cashPaid, split_upi: upiPaid } : {}),
      };
      for (const dueRow of rowsWithDue) {
        const items = parseItems(dueRow.items);
        const meta = dueMetaFrom(items);
        if (!meta) continue;
        const updated = { ...meta, amount: 0, paid_amount: paidAmount, payments, paid_on: paidOn };
        const dueIndex = items.findIndex(i => i?.id === 'DUE_PAYMENT');
        if (dueIndex >= 0) items[dueIndex] = updated;
        const settlementIndex = items.findIndex(i => i?.id === 'SETTLEMENT_INFO');
        if (settlementIndex >= 0) items[settlementIndex] = settlementInfo;
        else items.push(settlementInfo);
        const { error: metaError } = await sb.from('orders').update({ status: 'paid', items: JSON.stringify(items) }).eq('id', dueRow.id);
        if (metaError) throw metaError;
      }
      broadcastPing('orders');
      return NextResponse.json({ success: true, paid_amount: remaining, payment_method: paymentMethod, paid_on: paidOn });
    }

    const name = String(body.name || '').trim();
    const phone = String(body.phone || '').replace(/\D/g, '').slice(-10);
    const paidAmount = Number(body.paidAmount ?? 0);
    const paymentMethod = body.paymentMethod === 'UPI' ? 'UPI' : 'CASH';
    const discount = Math.max(0, Math.round(Number(body.discount) || 0));
    const table = String(body.table || '').trim();
    const orderIds = Array.isArray(body.order_ids)
      ? body.order_ids.map((id: any) => Number(id)).filter((id: number) => Number.isFinite(id) && id > 0)
      : [];

    if (!name || phone.length !== 10 || !Number.isInteger(paidAmount) || paidAmount < 0 || !table || orderIds.length === 0) {
      return errorResponse(new Error('Name, 10-digit phone, amount received, table, and order IDs are required'), 400);
    }

    const { data: orders, error: loadError } = await sb.from('orders')
      .select('id, items, status, table_number')
      .in('id', orderIds);
    if (loadError) throw loadError;
    if (!orders || orders.length === 0) return errorResponse(new Error('No matching orders found'), 404);

    if (orders.length !== orderIds.length || orders.some((row: any) => String(row.table_number) !== table || ['completed', 'paid', 'rejected', 'archived'].includes(row.status))) {
      return errorResponse(new Error('Orders must be active and belong to the selected table'), 409);
    }
    const billableItems = orders.flatMap((row: any) => parseItems(row.items));
    const foodItems = billableItems.filter((item: any) => item && !['NOTE', 'SETTLEMENT_INFO', 'PAYMENT_METHOD', 'CUSTOMER_INFO', 'RESERVATION_DETAILS', 'DUE_PAYMENT'].includes(String(item.id)));
    const subtotal = Math.round(foodItems.reduce((sum: number, item: any) => sum + Math.max(0, Number(item.price) || 0) * Math.max(0, Number(item.qty ?? item.quantity ?? 1) || 0), 0));
    const net = Math.max(0, subtotal - Math.min(subtotal, discount));
    if (!await isOwnerAuthorized(req) && subtotal > 0 && discount * 100 > subtotal * 20) {
      return errorResponse(new Error('Discount above 20% needs owner approval'), 403);
    }
    const billing = await loadBilling();
    const ac = body.acCharge === false ? 0 : acAmount(net, billing);
    const gst = Math.round((net + ac) * 0.05);
    const serviceCharge = body.serviceChargeEnabled === true ? Math.round(net * 0.05) : 0;
    const totalAmount = net + ac + gst + serviceCharge;
    if (totalAmount <= 0) return errorResponse(new Error('Bill total must be greater than zero'), 400);
    if (paidAmount >= totalAmount) return errorResponse(new Error('A due must leave at least one rupee outstanding; use Cash or UPI for a fully paid bill'), 400);

    const dueId = `DUE-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
    const dueMeta: DueMeta = {
      id: 'DUE_PAYMENT',
      due_id: dueId,
      name,
      phone,
      amount: totalAmount - paidAmount,
      total_amount: totalAmount,
      paid_amount: paidAmount,
      subtotal,
      discount: Math.min(subtotal, discount),
      gst,
      service_charge: serviceCharge,
      ac_charge: ac,
      payments: paidAmount > 0 ? [{ amount: paidAmount, method: paymentMethod, created_at: new Date().toISOString() }] : [],
      table,
      created_at: new Date().toISOString(),
    };

    for (const row of orders) {
      const items = parseItems(row.items);
      items.push(dueMeta);
      const { error } = await sb.from('orders')
        .update({ status: 'due', items: JSON.stringify(items) })
        .eq('id', row.id);
      if (error) throw error;
    }

    broadcastPing('orders');
    return NextResponse.json({ success: true, totalAmount, paidAmount, balanceDue: totalAmount - paidAmount });
  } catch (error: any) {
    console.error('Due payments POST failed:', error);
    return errorResponse(error);
  }
}
