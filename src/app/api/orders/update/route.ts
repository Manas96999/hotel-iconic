import { loadBilling } from '@/lib/billingServer';
import { acAmount } from '@/lib/billing';
import { NextResponse, after } from 'next/server';
import { isStaffAuthorized, isCashierAuthorized } from '@/lib/staffAuth';
import { isOwnerAuthorized, isPosAuthorized } from '@/lib/ownerAuth';
import { verifyTableToken } from '@/lib/security';
import { withTimeout } from '@/lib/supabaseBreaker';
import { getSupabaseAdmin } from '@/lib/serverSupabase';
import { broadcastPing } from '@/lib/live';
import { allocateInvoiceNo } from '@/lib/invoice';
import { audit } from '@/lib/audit';
import { mutateInventory, depleteStockForOrderItems, restoreStockForOrderItems } from '@/lib/inventoryStore';
import { pushKitchenAlert } from '@/lib/kitchenAlerts';

export const dynamic = 'force-dynamic';

const ALLOWED_STATUSES = [
  'awaiting_approval',
  'billing',
  'completed',
  'received',
  'pending',
  'preparing',
  'ready',
  'served',
  'archived',
  'rejected',
  'confirmed_reservation',
];

const META_ITEM_IDS = new Set(['NOTE', 'SETTLEMENT_INFO', 'PAYMENT_METHOD', 'CUSTOMER_INFO', 'RESERVATION_DETAILS', 'DUE_PAYMENT']);
const GST_RATE = 0.05;
const SERVICE_CHARGE_RATE = 0.05;
const DB_TIMEOUT_MS = 8000;
// Staff may give up to this much discount; more needs the owner (logged-in owner session)
const STAFF_MAX_DISCOUNT_PCT = 20;

function parseItems(raw: unknown): any[] {
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function foodSubtotal(items: any[]): number {
  let total = 0;
  for (const i of items) {
    if (!i || META_ITEM_IDS.has(String(i.id))) continue;
    const price = Number(i.price);
    const qty = Number(i.qty ?? i.quantity ?? 1);
    if (Number.isFinite(price) && Number.isFinite(qty) && price >= 0 && qty > 0) total += price * qty;
  }
  return total;
}

function discountableSubtotal(items: any[]): number {
  let total = 0;
  for (const i of items) {
    if (!i || META_ITEM_IDS.has(String(i.id)) || i.ignore_discount === true) continue;
    const price = Number(i.price);
    const qty = Number(i.qty ?? i.quantity ?? 1);
    if (Number.isFinite(price) && Number.isFinite(qty) && price >= 0 && qty > 0) total += price * qty;
  }
  return total;
}

function fail(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const {
      orderIds,
      status,
      paymentMethod,
      customerPhone,
      newTableNumber,
      discount,
      discountFromGrand,
      serviceCharge,
      acCharge,
      splitCash,
      table,
      tableToken,
      reason,
      editItem,
      editSettledBill,
    } = body;

    // 1. Validate order ids
    if (!orderIds || !Array.isArray(orderIds) || orderIds.length === 0) {
      return fail('Invalid or empty order IDs', 400);
    }
    if (orderIds.length > 100) return fail('Too many order IDs in single request', 400);

    const cleanOrderIds: number[] = Array.from(new Set(
      orderIds.map((id: any) => parseInt(String(id), 10)).filter((id: number) => !isNaN(id) && id > 0)
    ));
    if (cleanOrderIds.length === 0) return fail('No valid numeric order IDs provided', 400);

    // 2. Validate status
    if (status && !ALLOWED_STATUSES.includes(status)) return fail(`Invalid status: ${status}`, 400);

    // 3. Authorization. Everything requires staff EXCEPT a guest asking for their own table's bill.
    const isOwner = await isOwnerAuthorized(req);
    const isPos = await isPosAuthorized(req);
    const isAuthorizedStaff = (await isStaffAuthorized(req)) || isOwner || isPos;
    const actor = isOwner ? 'owner' : isPos ? 'pos' : isAuthorizedStaff ? 'staff' : 'guest';
    const cleanReason = typeof reason === 'string' ? reason.replace(/[<>]/g, '').trim().slice(0, 200) : '';
    const isCustomerBillRequest = status === 'billing' && !newTableNumber && !paymentMethod;
    if (!isAuthorizedStaff && !isCustomerBillRequest) {
      return fail('Unauthorized: Staff credentials required to perform this action.', 403);
    }

    const supabase = getSupabaseAdmin();

    // Load the orders being touched (needed for ownership checks and server-side totals)
    const { data: existing, error: loadError } = await withTimeout(
      () => supabase.from('orders').select('id, table_number, status, items, total_amount, order_number').in('id', cleanOrderIds),
      DB_TIMEOUT_MS
    );
    if (loadError) throw new Error(loadError.message);
    const dbOrders = (existing || []) as any[];
    if (dbOrders.length !== cleanOrderIds.length) return fail('One or more orders were not found.', 404);

    // Settled bills are final for staff: only the owner can void / move / re-tender them,
    // except explicit settled-bill editing which is permitted for Owner and Cashier / POS.
    const isEditingSettled = Boolean(editSettledBill && typeof editSettledBill === 'object');
    if (isEditingSettled) {
      if (!isOwner && !isPos && !(await isCashierAuthorized(req))) {
        return fail('Only the owner or cashier / POS counter can edit a settled bill.', 403);
      }
    } else if (isAuthorizedStaff && !isOwner && dbOrders.some((o: any) => o.status === 'completed') && !(status === 'completed' && !newTableNumber) && !(status === 'archived' && (isPos || await isCashierAuthorized(req)))) {
      return fail('This bill is already settled. Only the owner can change a settled bill.', 403);
    }

    // 3b. Guest bill request: signed table token + every order must belong to that table
    if (!isAuthorizedStaff) {
      const cleanTable = String(table || '').trim().slice(0, 30);
      if (!cleanTable) return fail('Table identifier required to request bill.', 400);
      if (!verifyTableToken(cleanTable, tableToken || null)) {
        return fail('Invalid or expired table session. Please scan table QR code.', 403);
      }
      for (const ord of dbOrders) {
        if (String(ord.table_number) !== cleanTable) {
          return fail('Security Alert: Cannot request bill for orders belonging to another table.', 403);
        }
        if (!['received', 'pending', 'preparing', 'ready', 'served', 'billing'].includes(ord.status)) {
          return fail('Cannot request bill for completed or archived orders.', 400);
        }
      }
    }

    // 4. Table shift / transfer (staff only)
    if (newTableNumber) {
      const cleanTargetTable = String(newTableNumber).trim().slice(0, 30);
      if (!cleanTargetTable) return fail('Invalid target table number', 400);
      const { error } = await withTimeout(
        () => supabase.from('orders').update({ table_number: cleanTargetTable }).in('id', cleanOrderIds),
        DB_TIMEOUT_MS
      );
      if (error) throw new Error(error.message);
      after(() => broadcastPing('orders', { tables: [...Array.from(new Set(dbOrders.map((o: any) => String(o.table_number)))), cleanTargetTable] }));
      after(() => audit(actor, 'TABLE_SHIFT', { orderIds: cleanOrderIds, from: Array.from(new Set(dbOrders.map((o: any) => String(o.table_number)))), to: cleanTargetTable }));
      return NextResponse.json({ success: true, message: `Table shifted to ${cleanTargetTable}` }, { status: 200 });
    }

    // 4b. Cancel an item / reduce its quantity on an open order (staff only, reason required, audited)
    if (editItem && typeof editItem === 'object') {
      if (!isAuthorizedStaff) return fail('Staff only.', 403);
      if (cleanOrderIds.length !== 1) return fail('Edit one order at a time.', 400);
      if (cleanReason.length < 2) return fail('A reason is required to cancel / reduce an item.', 400);
      const ord = dbOrders[0];
      if (['completed', 'rejected', 'archived'].includes(ord.status)) return fail('This order is closed and cannot be edited.', 409);
      const items = parseItems(ord.items);
      const idx = items.findIndex((i: any) => i && !META_ITEM_IDS.has(String(i.id)) && String(i.id) === String(editItem.itemId));
      if (idx < 0) return fail('Item not found on this order (it may already have been changed). Refresh and try again.', 404);
      const oldQty = Number(items[idx].qty ?? items[idx].quantity ?? 1);
      const parsedNewQty = Number(editItem.newQty);
      const newQty = Number.isFinite(parsedNewQty) ? Math.round(parsedNewQty * 1000) / 1000 : NaN;
      if (!Number.isFinite(newQty) || newQty < 0 || newQty >= oldQty) return fail('New quantity must be lower than the current quantity.', 400);
      const itemName = String(items[idx].name || '');
      if (newQty === 0) items.splice(idx, 1); else { items[idx].qty = newQty; if ('quantity' in items[idx]) items[idx].quantity = newQty; }
      const remainingFood = items.some((i: any) => i && !META_ITEM_IDS.has(String(i.id)) && Number(i.qty ?? i.quantity ?? 1) > 0);
      const patch: Record<string, any> = { items: JSON.stringify(items), total_amount: Math.round(foodSubtotal(items)) };
      if (!remainingFood) patch.status = 'rejected';
      const { error: eErr } = await withTimeout(() => supabase.from('orders').update(patch).eq('id', ord.id), DB_TIMEOUT_MS);
      if (eErr) throw new Error(eErr.message);
      after(() => broadcastPing('orders', { tables: [String(ord.table_number)] }));
      if (ord.status !== 'awaiting_approval') {
        after(async () => {
          try { await mutateInventory(() => restoreStockForOrderItems(String(ord.order_number || ord.id), [{ name: itemName, qty: oldQty - newQty }])); } catch (e) { console.error('[inventory] restore failed', (e as Error)?.message); }
          await pushKitchenAlert(String(ord.table_number), newQty === 0 ? `CANCEL ${oldQty}x ${itemName}${remainingFood ? '' : ' (whole order cancelled)'}` : `REDUCE ${itemName}: ${oldQty} → ${newQty}`);
          await broadcastPing('alerts', { table: String(ord.table_number) });
        });
      }
      after(() => audit(actor, 'ITEM_EDIT', { orderId: ord.id, table: ord.table_number, item: itemName, from: oldQty, to: newQty, orderCancelled: !remainingFood, reason: cleanReason }));
      return NextResponse.json({ success: true, message: newQty === 0 ? 'Item cancelled' : 'Quantity reduced', orderCancelled: !remainingFood }, { status: 200 });
    }

    // 4c. Edit an already-settled bill in-place from POS Register (Owner or Cashier / POS).
    // Replaces the stored line items & recomputes GST/AC/SC/Grand Total on the same bill_session_id
    // so reports and Register never double-count the old and new totals.
    if (isEditingSettled) {
      const sortedOrders = [...dbOrders].sort((a, b) => Number(a.id) - Number(b.id));
      const rawNewItems = Array.isArray(editSettledBill.items) ? editSettledBill.items : [];
      if (rawNewItems.length === 0 || rawNewItems.length > 100) {
        return fail('Bill must contain between 1 and 100 items.', 400);
      }

      const cleanItems: Array<{ id: string; name: string; qty: number; price: number; image: null; ignore_discount: boolean }> = [];
      for (let i = 0; i < rawNewItems.length; i++) {
        const it = rawNewItems[i];
        if (!it || typeof it !== 'object' || META_ITEM_IDS.has(String(it.id))) continue;
        const name = String(it.name || '').replace(/[<>]/g, '').trim().slice(0, 160);
        const qty = Math.round(Number(it.qty ?? it.quantity ?? 0) * 1000) / 1000;
        const price = Number(it.price);
        if (!name || !Number.isFinite(qty) || qty <= 0 || (!isAuthorizedStaff && qty > 100) || !Number.isFinite(price) || price < 0 || price > 100000) continue;
        cleanItems.push({
          id: String(it.id || `edited-${i}`).trim().slice(0, 80),
          name,
          qty,
          price: Math.round(price * 100) / 100,
          image: null,
          ignore_discount: it.ignore_discount === true,
        });
      }
      if (cleanItems.length === 0) {
        return fail('At least one valid item is required in the bill.', 400);
      }

      // Collect existing metadata and old item quantities for inventory delta
      let existingSInfo: any = null;
      let existingDueMeta: any = null;
      let existingPhone: string | null = null;
      let existingPayMethod: string | null = null;
      const existingNotes: any[] = [];
      const oldQtyByName = new Map<string, { name: string; qty: number }>();

      for (const ord of sortedOrders) {
        for (const it of parseItems(ord.items)) {
          if (!it) continue;
          if (it.id === 'SETTLEMENT_INFO' && !existingSInfo) existingSInfo = it;
          else if (it.id === 'DUE_PAYMENT' && !existingDueMeta) existingDueMeta = it;
          else if (it.id === 'PAYMENT_METHOD' && it.method && !existingPayMethod) existingPayMethod = it.method;
          else if (it.id === 'CUSTOMER_INFO' && it.phone && !existingPhone) existingPhone = String(it.phone);
          else if (it.id === 'NOTE') existingNotes.push(it);
          else if (!META_ITEM_IDS.has(String(it.id)) && it.name) {
            const key = String(it.name).toLowerCase().trim();
            const q = Number(it.qty ?? it.quantity ?? 1);
            if (Number.isFinite(q) && q > 0) {
              const cur = oldQtyByName.get(key);
              if (cur) cur.qty += q;
              else oldQtyByName.set(key, { name: String(it.name), qty: q });
            }
          }
        }
      }

      const newQtyByName = new Map<string, { name: string; qty: number }>();
      for (const it of cleanItems) {
        const key = it.name.toLowerCase().trim();
        const cur = newQtyByName.get(key);
        if (cur) cur.qty += it.qty;
        else newQtyByName.set(key, { name: it.name, qty: it.qty });
      }

      const addedItems: Array<{ name: string; qty: number }> = [];
      const removedItems: Array<{ name: string; qty: number }> = [];
      for (const [key, next] of newQtyByName.entries()) {
        const prevQty = oldQtyByName.get(key)?.qty || 0;
        if (next.qty > prevQty + 0.001) {
          addedItems.push({ name: next.name, qty: Math.round((next.qty - prevQty) * 100) / 100 });
        }
      }
      for (const [key, prev] of oldQtyByName.entries()) {
        const nextQty = newQtyByName.get(key)?.qty || 0;
        if (prev.qty > nextQty + 0.001) {
          removedItems.push({ name: prev.name, qty: Math.round((prev.qty - nextQty) * 100) / 100 });
        }
      }

      const subtotal = Math.round(foodSubtotal(cleanItems));
      const discountable = Math.round(discountableSubtotal(cleanItems));
      const requestedDiscount = editSettledBill.discount !== undefined
        ? Number(editSettledBill.discount)
        : Number(existingSInfo?.discount ?? 0);
      const billing = await loadBilling();
      const applyAcFlag = editSettledBill.acCharge !== undefined
        ? editSettledBill.acCharge !== false
        : existingSInfo ? Number(existingSInfo.ac_charge || 0) > 0 : billing.acEnabled;
      const cleanAc = applyAcFlag ? acAmount(subtotal, billing) : 0;
      const gst = Math.round((subtotal + cleanAc) * GST_RATE);
      const applyScFlag = editSettledBill.serviceCharge !== undefined
        ? Number(editSettledBill.serviceCharge) > 0
        : Number(existingSInfo?.service_charge || 0) > 0;
      const cleanServiceCharge = applyScFlag ? Math.round(subtotal * SERVICE_CHARGE_RATE) : 0;
      const baseGrand = subtotal + cleanAc + gst + cleanServiceCharge;
      const cleanDiscount = Math.min(baseGrand, Math.max(0, Math.round(Number.isFinite(requestedDiscount) ? requestedDiscount : 0)));
      const prevDiscount = Number(existingSInfo?.discount ?? 0);
      if (!isOwner && cleanDiscount > prevDiscount && discountable > 0 && cleanDiscount * 100 > discountable * STAFF_MAX_DISCOUNT_PCT) {
        return fail(`Discount above ${STAFF_MAX_DISCOUNT_PCT}% needs owner approval.`, 403);
      }
      const net = Math.max(0, subtotal - cleanDiscount);
      const grandTotal = Math.max(0, baseGrand - cleanDiscount);

      const validEditMethods = ['UPI', 'CASH', 'SWIGGY', 'ZOMATO', 'SPLIT'];
      const cleanPaymentMethod = validEditMethods.includes(editSettledBill.paymentMethod)
        ? editSettledBill.paymentMethod
        : (validEditMethods.includes(existingSInfo?.payment_method) ? existingSInfo.payment_method : (existingPayMethod || 'CASH'));

      let cleanSplitCash: number | undefined;
      let cleanSplitUpi: number | undefined;
      if (cleanPaymentMethod === 'SPLIT') {
        const rawSplitCash = editSettledBill.splitCash !== undefined
          ? Number(editSettledBill.splitCash)
          : Number(existingSInfo?.split_cash ?? 0);
        cleanSplitCash = Math.min(grandTotal, Math.max(0, Math.round(Number.isFinite(rawSplitCash) ? rawSplitCash : 0)));
        cleanSplitUpi = grandTotal - cleanSplitCash;
      }

      const settledAt = existingSInfo?.settled_at || new Date().toISOString();
      const billSessionId = existingSInfo?.bill_session_id || `BILL-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
      let invoiceNo: string | undefined = existingSInfo?.invoice_no;
      if (!invoiceNo) {
        try { invoiceNo = await allocateInvoiceNo(cleanOrderIds); } catch (e) { console.warn('[invoice] allocation failed', (e as Error)?.message); }
      }

      const newSettlementInfo = {
        id: 'SETTLEMENT_INFO',
        settled_at: settledAt,
        edited_at: new Date().toISOString(),
        edited_by: actor,
        bill_session_id: billSessionId,
        invoice_no: invoiceNo,
        payment_method: cleanPaymentMethod,
        subtotal,
        discount: cleanDiscount,
        gst,
        service_charge: cleanServiceCharge,
        ac_charge: cleanAc,
        grand_total: grandTotal,
        split_cash: cleanSplitCash,
        split_upi: cleanSplitUpi,
      };

      let targetStatus = 'completed';
      let updatedDueMeta: any = null;
      if (existingDueMeta) {
        updatedDueMeta = {
          ...existingDueMeta,
          subtotal,
          discount: cleanDiscount,
          gst,
          service_charge: cleanServiceCharge,
          ac_charge: cleanAc,
          total_amount: grandTotal,
          payments: Array.isArray(existingDueMeta.payments) ? existingDueMeta.payments.map((p: any) => ({ ...p })) : [],
        };
        const pIdx = editSettledBill.duePaymentIndex !== undefined && Number.isInteger(Number(editSettledBill.duePaymentIndex))
          ? Number(editSettledBill.duePaymentIndex)
          : updatedDueMeta.payments.length - 1;
        const editedPaidAmt = editSettledBill.duePaidAmount !== undefined
          ? Math.max(0, Math.round(Number(editSettledBill.duePaidAmount) || 0))
          : undefined;
        const editedDueMethod = cleanPaymentMethod === 'UPI' ? 'UPI' : 'CASH';
        if (pIdx >= 0 && pIdx < updatedDueMeta.payments.length) {
          updatedDueMeta.payments[pIdx] = {
            ...updatedDueMeta.payments[pIdx],
            ...(editedPaidAmt !== undefined ? { amount: editedPaidAmt } : {}),
            method: editedDueMethod,
          };
        } else if (editedPaidAmt !== undefined && editedPaidAmt > 0) {
          updatedDueMeta.payments.push({ amount: editedPaidAmt, method: editedDueMethod, created_at: new Date().toISOString() });
        }
        const totalDuePaid = updatedDueMeta.payments.reduce((s: number, p: any) => s + Math.max(0, Number(p?.amount) || 0), 0);
        updatedDueMeta.paid_amount = totalDuePaid;
        updatedDueMeta.amount = Math.max(0, grandTotal - totalDuePaid);
        targetStatus = updatedDueMeta.amount > 0 ? 'due' : 'paid';
        if (targetStatus === 'paid' && !updatedDueMeta.paid_on) {
          updatedDueMeta.paid_on = new Date().toISOString();
        }
      }

      const sharedMeta = [
        ...(targetStatus === 'completed' || targetStatus === 'paid' ? [newSettlementInfo] : []),
        ...(updatedDueMeta ? [updatedDueMeta] : []),
        { id: 'PAYMENT_METHOD', method: cleanPaymentMethod },
        ...(existingPhone ? [{ id: 'CUSTOMER_INFO', phone: existingPhone }] : []),
      ];

      const primaryOrd = sortedOrders[0];
      const primaryItems = [...cleanItems, ...existingNotes, ...sharedMeta];
      const { data: updatedPrimary, error: primaryErr } = await withTimeout(
        () => supabase
          .from('orders')
          .update({ status: targetStatus, total_amount: subtotal, items: JSON.stringify(primaryItems) })
          .eq('id', primaryOrd.id)
          .select()
          .single(),
        DB_TIMEOUT_MS
      );
      if (primaryErr) throw new Error(primaryErr.message);

      for (const secondaryOrd of sortedOrders.slice(1)) {
        const { error: secErr } = await withTimeout(
          () => supabase
            .from('orders')
            .update({ status: targetStatus, total_amount: 0, items: JSON.stringify(sharedMeta) })
            .eq('id', secondaryOrd.id),
          DB_TIMEOUT_MS
        );
        if (secErr) throw new Error(secErr.message);
      }

      after(async () => {
        await broadcastPing('orders', { tables: Array.from(new Set(sortedOrders.map((o: any) => String(o.table_number)))) });
        if (addedItems.length > 0) {
          try { await mutateInventory(() => depleteStockForOrderItems(String(primaryOrd.order_number || primaryOrd.id), addedItems)); } catch (e) { console.error('[inventory] edit deplete failed', (e as Error)?.message); }
        }
        if (removedItems.length > 0) {
          try { await mutateInventory(() => restoreStockForOrderItems(String(primaryOrd.order_number || primaryOrd.id), removedItems)); } catch (e) { console.error('[inventory] edit restore failed', (e as Error)?.message); }
        }
        await audit(actor, 'EDIT_SETTLED_BILL', {
          orderIds: cleanOrderIds,
          table: primaryOrd.table_number,
          invoiceNo,
          oldGrandTotal: existingSInfo?.grand_total ?? null,
          newGrandTotal: grandTotal,
          method: cleanPaymentMethod,
          addedItems,
          removedItems,
        });
      });

      return NextResponse.json({
        success: true,
        message: 'Bill updated successfully',
        order: updatedPrimary,
        financials: {
          subtotal,
          discount: cleanDiscount,
          acCharge: cleanAc,
          gst,
          serviceCharge: cleanServiceCharge,
          grandTotal,
          paymentMethod: cleanPaymentMethod,
          splitCash: cleanSplitCash,
          splitUpi: cleanSplitUpi,
          invoiceNo,
          billSessionId,
        },
      }, { status: 200 });
    }

    // 5. Settlement / payment (staff only: guests can only reach the plain status path above)
    const validMethods = ['UPI', 'CASH', 'SWIGGY', 'ZOMATO', 'SPLIT'];
    const cleanPaymentMethod = validMethods.includes(paymentMethod) ? paymentMethod : null;
    const cleanPhone = customerPhone ? String(customerPhone).replace(/\D/g, '').slice(-15) : null;
    const isCompleting = status === 'completed';

    if (cleanPaymentMethod || cleanPhone || isCompleting) {
      if ((cleanPaymentMethod || isCompleting) && !(await isCashierAuthorized(req)) && !isPos) {
        return fail('Only the cashier / POS counter can settle bills. Unlock this device with the Cashier PIN.', 403);
      }
      const toSettle = isCompleting ? dbOrders.filter(o => o.status !== 'completed') : dbOrders;
      if (isCompleting && toSettle.length === 0) {
        // Another terminal already settled these orders: succeed idempotently, never re-stamp.
        // But a customer phone typed AFTER settlement (WhatsApp invoice prompt) must still be saved for CRM.
        if (cleanPhone) {
          for (const ord of dbOrders) {
            const items = parseItems(ord.items).filter((i: any) => i && i.id !== 'CUSTOMER_INFO');
            items.push({ id: 'CUSTOMER_INFO', phone: cleanPhone });
            const { error } = await withTimeout(
              () => supabase.from('orders').update({ items: JSON.stringify(items) }).eq('id', ord.id), DB_TIMEOUT_MS);
            if (error) throw new Error(error.message);
          }
        }
        return NextResponse.json({ success: true, message: 'Orders were already settled' }, { status: 200 });
      }

      // Totals are recomputed on the server from the stored line items. Client-sent
      // totals are never trusted; only the discount / service-charge *choices* are used.
      const billable = dbOrders.filter(o => o.status !== 'rejected');
      const subtotal = Math.round(billable.reduce((sum, o) => sum + foodSubtotal(parseItems(o.items)), 0));
      const discountable = Math.round(
        billable.reduce((sum, o) => sum + discountableSubtotal(parseItems(o.items)), 0)
      );
      const billing = await loadBilling();
      let cleanDiscount = Math.min(discountable, Math.max(0, Math.round(Number(discount) || 0)));
      let net = subtotal - cleanDiscount;
      // AC hall charge: applied when the owner has it on, unless staff waive it for this bill.
      let cleanAc = acCharge === false ? 0 : acAmount(net, billing);
      let gst = Math.round((net + cleanAc) * GST_RATE);
      let cleanServiceCharge = Number(serviceCharge) > 0 ? Math.round(net * SERVICE_CHARGE_RATE) : 0;
      let grandTotal = net + cleanAc + gst + cleanServiceCharge;

      if (discountFromGrand === true) {
        cleanAc = acCharge === false ? 0 : acAmount(subtotal, billing);
        gst = Math.round((subtotal + cleanAc) * GST_RATE);
        cleanServiceCharge = Number(serviceCharge) > 0 ? Math.round(subtotal * SERVICE_CHARGE_RATE) : 0;
        const baseGrand = subtotal + cleanAc + gst + cleanServiceCharge;
        cleanDiscount = Math.min(baseGrand, Math.max(0, Math.round(Number(discount) || 0)));
        grandTotal = Math.max(0, baseGrand - cleanDiscount);
        net = Math.max(0, subtotal - cleanDiscount);
      }

      if (!isOwner && discountable > 0 && cleanDiscount * 100 > discountable * STAFF_MAX_DISCOUNT_PCT) {
        return fail(`Discount above ${STAFF_MAX_DISCOUNT_PCT}% needs owner approval. Ask the owner to log in or apply it.`, 403);
      }

      let cleanSplitCash: number | undefined;
      let cleanSplitUpi: number | undefined;
      if (cleanPaymentMethod === 'SPLIT') {
        cleanSplitCash = Math.min(grandTotal, Math.max(0, Math.round(Number(splitCash) || 0)));
        cleanSplitUpi = grandTotal - cleanSplitCash;
      }

      const settledAt = new Date().toISOString();
      const billSessionId = `BILL-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
      let invoiceNo: string | undefined;
      if (isCompleting) {
        try { invoiceNo = await allocateInvoiceNo(cleanOrderIds); } catch (e) { console.warn('[invoice] allocation failed', (e as Error)?.message); }
      }
      const finalStatus = status || 'completed';

      for (const ord of toSettle) {
        const items = parseItems(ord.items).filter(
          (i: any) => i && i.id !== 'SETTLEMENT_INFO' && i.id !== 'PAYMENT_METHOD' && i.id !== 'CUSTOMER_INFO'
        );

        if (isCompleting || cleanPaymentMethod) {
          items.push({
            id: 'SETTLEMENT_INFO',
            settled_at: settledAt,
            bill_session_id: billSessionId,
            invoice_no: invoiceNo,
            payment_method: cleanPaymentMethod || 'CASH',
            subtotal,
            discount: cleanDiscount,
            gst,
            service_charge: cleanServiceCharge,
            ac_charge: cleanAc,
            grand_total: grandTotal,
            split_cash: cleanSplitCash,
            split_upi: cleanSplitUpi,
          });
        }
        if (cleanPaymentMethod) items.push({ id: 'PAYMENT_METHOD', method: cleanPaymentMethod });
        if (cleanPhone) items.push({ id: 'CUSTOMER_INFO', phone: cleanPhone });

        const { error } = await withTimeout(
          () => supabase.from('orders').update({ status: finalStatus, items: JSON.stringify(items) }).eq('id', ord.id),
          DB_TIMEOUT_MS
        );
        if (error) throw new Error(error.message);
      }

      after(() => broadcastPing('orders', { tables: Array.from(new Set(dbOrders.map((o: any) => String(o.table_number)))) }));
      after(() => audit(actor, 'SETTLE', { orderIds: cleanOrderIds, table: dbOrders[0]?.table_number, invoiceNo, method: cleanPaymentMethod, subtotal, discount: cleanDiscount, gst, serviceCharge: cleanServiceCharge, acCharge: cleanAc, grandTotal, reason: cleanReason || undefined }));
      return NextResponse.json({ success: true, message: 'Orders updated securely', grandTotal, invoiceNo }, { status: 200 });
    }

    // 6. Plain status change (kitchen progress, guest bill request, reject/archive)
    if (!status) return fail('Nothing to update.', 400);
    if (status === 'rejected' && isAuthorizedStaff && cleanReason.length < 2) {
      return fail('A reason is required to reject / void an order.', 400);
    }
    // A bill request must never pull food that is still being cooked off the kitchen screen:
    // only orders that are ready / served move to 'billing'.
    let idsToUpdate = cleanOrderIds;
    if (status === 'billing') {
      idsToUpdate = dbOrders.filter((o: any) => ['received', 'pending', 'preparing', 'ready', 'served', 'billing'].includes(o.status)).map((o: any) => o.id);
      if (idsToUpdate.length === 0) {
        return fail('Your food is still being prepared. The bill can be requested once it is served.', 409);
      }
    }
    const { error } = await withTimeout(
      () => supabase.from('orders').update({ status }).in('id', idsToUpdate),
      DB_TIMEOUT_MS
    );
    if (error) throw new Error(error.message);

    after(() => broadcastPing('orders', { tables: Array.from(new Set(dbOrders.map((o: any) => String(o.table_number)))) }));
    if (status === 'received') {
      // Staff accepted a QR order that was waiting for confirmation: now it reaches the kitchen and stock is deducted
      const approved = dbOrders.filter((o: any) => o.status === 'awaiting_approval');
      if (approved.length > 0) {
        after(async () => {
          for (const o of approved) {
            try { await mutateInventory(() => depleteStockForOrderItems(String(o.id), parseItems(o.items).filter((i: any) => i && !META_ITEM_IDS.has(String(i.id))))); } catch (e) { console.error('[inventory] deduction failed on approve', (e as Error)?.message); }
          }
          await audit(actor, 'APPROVE_QR_ORDER', { orderIds: approved.map((o: any) => o.id), table: approved[0].table_number });
        });
      }
    }
    if (status === 'rejected') {
      // Order cancelled after it had reached the kitchen: stock goes back and the cook is warned
      const reached = dbOrders.filter((o: any) => ['received', 'pending', 'preparing', 'ready', 'served', 'billing'].includes(o.status));
      if (reached.length > 0) {
        after(async () => {
          for (const o of reached) {
            try { await mutateInventory(() => restoreStockForOrderItems(String(o.order_number || o.id), parseItems(o.items).filter((i: any) => i && !META_ITEM_IDS.has(String(i.id))))); } catch (e) { console.error('[inventory] restore failed', (e as Error)?.message); }
            await pushKitchenAlert(String(o.table_number), `ORDER CANCELLED (KOT #${o.order_number || o.id})`);
          }
          await broadcastPing('alerts');
        });
      }
    }
    if (status === 'rejected' || status === 'archived') {
      after(() => audit(actor, status === 'rejected' ? 'VOID_ORDER' : 'ARCHIVE_ORDER', { orderIds: cleanOrderIds, table: dbOrders[0]?.table_number, reason: cleanReason || undefined }));
    }
    return NextResponse.json({ success: true, message: 'Orders updated securely' }, { status: 200 });
  } catch (error: any) {
    console.error('Orders update API error:', error);
    return fail('Could not save the change. Please try again.', 503);
  }
}
