import { NextResponse, after } from 'next/server';
import { randomInt } from 'crypto';
import { isStaffAuthorized } from '@/lib/staffAuth';
import { isOwnerAuthorized, isPosAuthorized } from '@/lib/ownerAuth';
import { verifyTableToken, billSig } from '@/lib/security';
import { depleteStockForOrderItems, mutateInventory } from '@/lib/inventoryStore';
import { broadcastPing } from '@/lib/live';
import { mergeMenu } from '@/lib/menuSource';
import { isValidMenuNameChoice } from '@/lib/menuNameChoices';
import { withTimeout } from '@/lib/supabaseBreaker';
import { getSupabaseAdmin } from '@/lib/serverSupabase';
import { getClientIp } from '@/lib/env';

export const dynamic = 'force-dynamic';

// ---- Single-process in-memory state (deployment target: ONE always-on Node server) ----
const ipRateLimitMap = new Map<string, { count: number; resetAt: number }>();
let menuCache: { at: number; items: any[] } | null = null;

const MENU_CACHE_MS = 8_000;
const TABLE_COOLDOWN_MS = 6000;

// Periodically purge expired entries so the maps cannot grow without bound.
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of ipRateLimitMap) if (v.resetAt <= now) ipRateLimitMap.delete(k);
}, 60_000).unref?.();

function sanitizeText(str: string): string {
  return String(str || '')
    .replace(/[<>'"`;()]/g, '')
    .trim()
    .slice(0, 500);
}

async function getMenuItems(): Promise<any[]> {
  if (menuCache && Date.now() - menuCache.at < MENU_CACHE_MS) return menuCache.items;
  const supabase = getSupabaseAdmin();
  const { data, error } = await withTimeout(() => supabase.from('menu').select('*'), 8000);
  if (error) throw new Error(`Menu lookup failed: ${error.message}`);
  const items = mergeMenu(data as any[]);
  menuCache = { at: Date.now(), items };
  return items;
}

export async function POST(req: Request) {
  try {
    const isStaff = (await isStaffAuthorized(req)) || (await isOwnerAuthorized(req)) || (await isPosAuthorized(req));
    const idempotencyKey = (req.headers.get('idempotency-key') || '').slice(0, 100) || null;

    // 1. IP Rate Limiting (skipped for authenticated staff)
    if (!isStaff) {
      const clientIp = getClientIp(req);
      const now = Date.now();
      const ipLimit = ipRateLimitMap.get(clientIp);
      if (ipLimit && ipLimit.resetAt > now) {
        if (ipLimit.count >= 15) {
          return NextResponse.json(
            { success: false, message: 'Too many order attempts. Please wait 60 seconds.' },
            { status: 429 }
          );
        }
        ipLimit.count += 1;
      } else {
        ipRateLimitMap.set(clientIp, { count: 1, resetAt: now + 60000 });
      }
    }

    const body = await req.json();
    const { table_number, items, token } = body;

    // 2. Table validation
    const cleanTableNumber = sanitizeText(table_number).slice(0, 30);
    if (!cleanTableNumber) {
      return NextResponse.json({ success: false, message: 'Valid table identifier required' }, { status: 400 });
    }

    if (!isStaff && !verifyTableToken(cleanTableNumber, token || null)) {
      return NextResponse.json(
        { success: false, message: 'Invalid or expired table session. Please scan table QR code.' },
        { status: 403 }
      );
    }

    // 4. Cart validation
    if (!items || !Array.isArray(items) || items.length === 0) {
      return NextResponse.json({ success: false, message: 'Cart cannot be empty' }, { status: 400 });
    }
    if (items.length > 50) {
      return NextResponse.json({ success: false, message: 'Too many items in a single order' }, { status: 400 });
    }

    // 5. Server-side price verification (authoritative menu from the database)
    const menuItemsList = await getMenuItems();

    let totalAmount = 0;
    const validatedItems: any[] = [];
    const unavailableNames: string[] = [];

    for (const item of items) {
      if (typeof item !== 'object' || !item.id) continue;

      if (item.id === 'NOTE') {
        const safeNote = sanitizeText(item.name);
        if (safeNote) {
          validatedItems.push({ id: 'NOTE', name: safeNote, qty: 1, image: null, price: 0 });
        }
        continue;
      }

      const rawQty = Number(item.qty !== undefined ? item.qty : (item.quantity !== undefined ? item.quantity : 1));
      const qty = isStaff
        ? (Number.isFinite(rawQty) ? Math.round(rawQty * 1000) / 1000 : NaN)
        : parseInt(String(item.qty !== undefined ? item.qty : (item.quantity !== undefined ? item.quantity : 1)), 10);
      if (!Number.isFinite(qty) || qty <= 0 || (!isStaff && qty > 100)) continue;

      const menuDbItem = menuItemsList.find((m) =>
        String(m.id) === String(item.id) ||
        (item.name && String(m.name || '').toLowerCase().trim() === String(item.name).toLowerCase().trim())
      );
      if (menuDbItem && menuDbItem.is_available === false) {
        unavailableNames.push(String(menuDbItem.name));
        continue;
      }
      if (menuDbItem) {
        const effectivePrice = (isStaff && item.price !== undefined && Number.isFinite(Number(item.price)) && Number(item.price) >= 0)
          ? Number(item.price)
          : Number(menuDbItem.price);
        totalAmount += effectivePrice * qty;
        const requestedName = sanitizeText(item.name);
        const orderName = requestedName && isValidMenuNameChoice(menuDbItem.name, requestedName)
          ? requestedName
          : menuDbItem.name;
        const itemNote = item.note ? sanitizeText(String(item.note)).slice(0, 120) : '';
        validatedItems.push({
          id: String(item.id),
          name: orderName,
          qty,
          image: menuDbItem.image_url,
          price: effectivePrice,
          ...(itemNote ? { note: itemNote } : {}),
        });
      } else if (isStaff && item.name && item.price !== undefined) {
        // Authenticated staff may enter custom off-menu items
        const customPrice = Math.max(0, Number(item.price) || 0);
        const itemNote = item.note ? sanitizeText(String(item.note)).slice(0, 120) : '';
        totalAmount += customPrice * qty;
        validatedItems.push({
          id: String(item.id),
          name: sanitizeText(item.name),
          qty,
          image: null,
          price: customPrice,
          ...(itemNote ? { note: itemNote } : {}),
        });
      }
    }

    if (unavailableNames.length > 0) {
      return NextResponse.json({ success: false, message: `${Array.from(new Set(unavailableNames)).join(', ')} is currently unavailable. Please remove it and order again.` }, { status: 409 });
    }
    if (!isStaff && totalAmount > 20000) {
      return NextResponse.json({ success: false, message: 'Order value too high for self-ordering. Please call the staff.' }, { status: 400 });
    }

    if (!validatedItems.some(i => i.id !== 'NOTE')) {
      return NextResponse.json({ success: false, message: 'No valid items found in order' }, { status: 400 });
    }

    // 6. Insert into the database. If this fails the caller is told so and can retry;
    //    we never park the order somewhere the kitchen can't see it.
    const supabase = getSupabaseAdmin();

    // Duplicate-submit protection that works across serverless instances (state lives in the DB):
    //  - same Idempotency-Key  => return the order already created (double tap / network retry)
    //  - guests: no 2nd order for the same table within a few seconds
    if (idempotencyKey) {
      const { data: dup, error: dupErr } = await withTimeout(
        () => supabase.from('orders').select('*').eq('client_key', idempotencyKey).maybeSingle(), 8000);
      if (!dupErr && dup) {
        return NextResponse.json(
          { success: true, message: 'Order placed securely', orderNumber: dup.order_number, order: dup }, { status: 200 });
      }
      // dupErr (e.g. column not migrated yet) is ignored: we simply skip this protection.
    }
    if (!isStaff) {
      const since = new Date(Date.now() - TABLE_COOLDOWN_MS).toISOString();
      const { data: recent } = await withTimeout(
        () => supabase.from('orders').select('id').eq('table_number', cleanTableNumber).gte('created_at', since).limit(1), 8000);
      if (recent && recent.length > 0) {
        return NextResponse.json(
          { success: false, message: 'An order was just submitted. Please wait a moment.' }, { status: 429 });
      }
    }

    // QR abuse protection: the FIRST order from a table that has nothing open must be confirmed by staff
    // (captain / POS taps Accept) before it reaches the kitchen. Fake / remote orders are simply rejected and
    // never cost food. Once a table is seated (it has an open order), further orders go straight through.
    // Set QR_ORDER_APPROVAL=off to disable.
    let initialStatus = 'received';
    if (!isStaff && (process.env.QR_ORDER_APPROVAL || 'on').toLowerCase() !== 'off') {
      const since8h = new Date(Date.now() - 8 * 3600 * 1000).toISOString();
      const { data: open } = await withTimeout(
        () => supabase.from('orders').select('id, status').eq('table_number', cleanTableNumber)
          .in('status', ['awaiting_approval', 'received', 'pending', 'preparing', 'ready', 'served', 'billing']).gte('created_at', since8h).limit(20), 8000);
      const rows = (open || []) as any[];
      const pendingCount = rows.filter(r => r.status === 'awaiting_approval').length;
      if (pendingCount >= 3) {
        return NextResponse.json({ success: false, message: 'Your orders are being confirmed by our team. Please wait a moment before adding more.' }, { status: 429 });
      }
      // empty table, or still waiting on its first confirmation (max 3 such orders, so spam can't pile up)
      if (rows.length === 0 || pendingCount > 0) initialStatus = 'awaiting_approval';
    }

    const orderNumber = String(randomInt(100000, 1000000));
    const baseRow: Record<string, any> = {
      table_number: cleanTableNumber,
      status: initialStatus,
      items: JSON.stringify(validatedItems),
      total_amount: Math.round(totalAmount * 100) / 100,
      order_number: orderNumber,
    };
    let insertRes = await withTimeout(
      () => supabase.from('orders').insert(idempotencyKey ? { ...baseRow, client_key: idempotencyKey } : baseRow).select().single(), 8000);
    if (insertRes.error && idempotencyKey) {
      const e: any = insertRes.error;
      if (e.code === '23505') {
        // A parallel request with the same Idempotency-Key won the race: return ITS order, never a 2nd one.
        const { data: winner } = await withTimeout(
          () => supabase.from('orders').select('*').eq('client_key', idempotencyKey).maybeSingle(), 8000);
        if (winner) {
          return NextResponse.json(
            { success: true, message: 'Order placed securely', orderNumber: winner.order_number, order: winner }, { status: 200 });
        }
      } else if (e.code === '42703' || e.code === 'PGRST204' || /column/i.test(String(e.message))) {
        // client_key column not migrated yet: place the order without duplicate protection
        insertRes = await withTimeout(() => supabase.from('orders').insert(baseRow).select().single(), 8000);
      }
    }
    const { data: createdOrder, error: insertError } = insertRes;

    if (insertError || !createdOrder) {
      throw new Error(`Order insert failed: ${insertError?.message || 'no row returned'}`);
    }

    // 7. Broadcast immediately (capped at ~300ms) so POS wakes up without waiting for after()
    try {
      await Promise.race([
        broadcastPing('orders', {
          table: cleanTableNumber,
          event: initialStatus === 'awaiting_approval' ? 'approval' : 'new',
        }),
        new Promise<void>((resolve) => setTimeout(resolve, 300)),
      ]);
    } catch {}

    // 8. After the response is sent: stock deduction (not on the guest's critical path)
    after(async () => {
      if (initialStatus === 'received') {
        try {
          await mutateInventory(() => depleteStockForOrderItems(orderNumber, validatedItems));
        } catch (invErr: any) {
          console.error('[inventory] stock deduction FAILED for order', orderNumber, invErr?.message);
        }
      }
    });

    const response = { success: true, message: 'Order placed securely', orderNumber, order: createdOrder };
    return NextResponse.json(response, { status: 200 });
  } catch (error) {
    console.error('Checkout API error:', error);
    return NextResponse.json(
      { success: false, message: 'Could not place the order right now. Please try again in a moment.' },
      { status: 503 }
    );
  }
}

const GUEST_VISIBLE_HOURS = 8;
const STAFF_DEFAULT_LIMIT = 1000;
const STAFF_MAX_LIMIT = 5000;

export async function GET(req: Request) {
  try {
    const isStaff = (await isStaffAuthorized(req)) || (await isOwnerAuthorized(req)) || (await isPosAuthorized(req));
    const url = new URL(req.url);
    const table = url.searchParams.get('table');
    const token = url.searchParams.get('token');
    const statusParam = url.searchParams.get('status');
    const orderIdParam = url.searchParams.get('id');
    const excludeParam = url.searchParams.get('exclude');
    const fromParam = url.searchParams.get('from');
    const toParam = url.searchParams.get('to');
    const limitParam = parseInt(url.searchParams.get('limit') || '', 10);

    // Guests may only read their OWN table, proven by the signed QR token.
    if (!isStaff) {
      if (!table || !verifyTableToken(table, token)) {
        return NextResponse.json(
          { success: false, orders: [], error: 'Unauthorized' },
          { status: 401, headers: { 'Cache-Control': 'no-store' } }
        );
      }
    }

    const supabase = getSupabaseAdmin();
    const staffLimit = Number.isFinite(limitParam) && limitParam > 0 ? Math.min(limitParam, STAFF_MAX_LIMIT) : STAFF_DEFAULT_LIMIT;
    const buildQuery = () => {
    let query = supabase.from('orders').select('*').order('created_at', { ascending: false }).order('id', { ascending: false });

    if (orderIdParam) query = query.eq('id', orderIdParam);
    if (table) query = query.eq('table_number', table);
    if (statusParam) {
      const statuses = statusParam.split(',').map(s => s.trim()).filter(Boolean);
      if (statuses.length > 0) query = query.in('status', statuses);
    }
    if (!isStaff) {
      const since = new Date(Date.now() - GUEST_VISIBLE_HOURS * 3600 * 1000).toISOString();
      query = query.gte('created_at', since).limit(100);
    } else {
      // Staff-only filters (used by dashboard / sales / reservations / cashier screens)
      if (excludeParam) {
        for (const st of excludeParam.split(',').map(x => x.trim()).filter(Boolean)) {
          query = query.neq('status', st);
        }
      }
      if (fromParam && !isNaN(Date.parse(fromParam))) query = query.gte('created_at', fromParam);
      if (toParam && !isNaN(Date.parse(toParam))) query = query.lte('created_at', toParam);
    }
    return query;
    };

    // Supabase/PostgREST silently caps a response at 1000 rows, so big report ranges are read page by page.
    let data: any[] = [];
    if (!isStaff) {
      const r = await withTimeout(() => buildQuery(), 8000);
      if (r.error) throw new Error(r.error.message);
      data = (r.data || []) as any[];
    } else {
      const PAGE = 1000;
      for (let from = 0; from < staffLimit; from += PAGE) {
        const to = Math.min(from + PAGE, staffLimit) - 1;
        const r = await withTimeout(() => buildQuery().range(from, to), 8000);
        if (r.error) throw new Error(r.error.message);
        const rows = (r.data || []) as any[];
        data.push(...rows);
        if (rows.length < to - from + 1) break;
      }
    }

    const seenIds = new Set<string>();
    const uniqueOrders: any[] = [];
    for (const o of (data || []) as any[]) {
      const idKey = String(o.id);
      if (seenIds.has(idKey)) continue;
      seenIds.add(idKey);

      if (!isStaff) {
        // Strip private metadata (customer phone, payment info) from guest responses.
        const { customer_phone, payment_method, ...rest } = o;
        let guestItems = rest.items;
        try {
          const parsed = typeof guestItems === 'string' ? JSON.parse(guestItems) : guestItems;
          if (Array.isArray(parsed)) {
            guestItems = JSON.stringify(
              parsed.filter((i: any) => i && i.id !== 'CUSTOMER_INFO' && i.id !== 'PAYMENT_METHOD')
            );
          }
        } catch {}
        uniqueOrders.push({ ...rest, items: guestItems, bill_sig: billSig(rest.id) });
      } else {
        uniqueOrders.push({ ...o, bill_sig: billSig(o.id) });
      }
    }

    return NextResponse.json(
      { success: true, orders: uniqueOrders },
      { status: 200, headers: { 'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate' } }
    );
  } catch (error: any) {
    console.error('GET /api/orders error:', error);
    return NextResponse.json({ success: false, orders: [], error: 'Failed to fetch orders' }, { status: 503 });
  }
}
