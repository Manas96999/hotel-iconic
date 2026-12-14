import { NextResponse } from 'next/server';
import { isStaffAuthorized } from '@/lib/staffAuth';
import { isOwnerAuthorized, isPosAuthorized } from '@/lib/ownerAuth';
import { allocateInvoiceNo } from '@/lib/invoice';
import { getSupabaseAdmin } from '@/lib/serverSupabase';

export const dynamic = 'force-dynamic';

function parseItems(raw: unknown): any[] {
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function discountableSubtotal(items: any[]): number {
  return items.reduce((sum, item) => {
    if (
      !item ||
      ['NOTE', 'SETTLEMENT_INFO', 'PAYMENT_METHOD', 'CUSTOMER_INFO'].includes(String(item.id)) ||
      item.ignore_discount === true
    ) return sum;
    const price = Number(item.price);
    const qty = Number(item.qty ?? item.quantity ?? 1);
    return Number.isFinite(price) && Number.isFinite(qty) && price >= 0 && qty > 0
      ? sum + price * qty
      : sum;
  }, 0);
}

// Staff-only: returns the (stable) sequential invoice number for a bill's order ids.
export async function POST(req: Request) {
  try {
    if (!((await isStaffAuthorized(req)) || (await isOwnerAuthorized(req)) || (await isPosAuthorized(req)))) {
      return NextResponse.json({ success: false, message: 'Unauthorized' }, { status: 403 });
    }
    const { orderIds, discountMode, discountValue } = await req.json();
    const ids = Array.isArray(orderIds)
      ? orderIds.map((x: any) => parseInt(String(x), 10)).filter((n: number) => n > 0).slice(0, 100)
      : [];
    if (ids.length === 0) return NextResponse.json({ success: false, message: 'No order ids' }, { status: 400 });
    const invoiceNo = await allocateInvoiceNo(ids);
    const { data: rows } = await getSupabaseAdmin().from('orders').select('items').in('id', ids);
    const subtotal = (rows || []).reduce(
      (sum: number, row: any) => sum + discountableSubtotal(parseItems(row.items)),
      0
    );
    const value = Math.max(0, Number(discountValue) || 0);
    const discountAmount = discountMode === 'percent'
      ? Math.min(subtotal, Math.round(subtotal * Math.min(100, value) / 100))
      : Math.min(subtotal, Math.round(value));
    return NextResponse.json({ success: true, invoiceNo, discountAmount, discountableSubtotal: subtotal });
  } catch (e) {
    return NextResponse.json({ success: false, message: 'Could not allocate invoice number' }, { status: 503 });
  }
}
