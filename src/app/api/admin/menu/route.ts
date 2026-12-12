import { NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/serverSupabase';
import { isStaffAuthorized } from '@/lib/staffAuth';
import { isOwnerAuthorized } from '@/lib/ownerAuth';
import { mergeMenu } from '@/lib/menuSource';
import { BRAND } from '@/lib/brand';
import { DEFAULT_MENU_ITEMS } from '@/lib/defaultMenu';

function errorResponse(err: any, status = 500) {
  return NextResponse.json(
    {
      success: false,
      error: err?.message || 'Menu request failed',
      details: err?.details ?? null,
      hint: err?.hint ?? null,
      code: err?.code ?? null,
    },
    { status },
  );
}

function normalizeMenuData(input: any) {
  if (!input || typeof input !== 'object') return {};

  const allowed: Record<string, any> = {};
  const validFields = [
    'name', 'price', 'base_price', 'category', 'section', 'description', 'image', 'image_url',
    'original_price', 'is_veg', 'is_available', 'prep_time', 'short_code', 'short_code_2',
    'choice', 'dine_in', 'pickup', 'delivery', 'ac_price', 'garden_price', 'rooftop_price',
    'terrace_price', 'home_delivery_price', 'ac_enabled', 'garden_enabled',
    'rooftop_enabled', 'terrace_enabled', 'home_delivery_enabled', 'hsn_code',
    'ignore_tax', 'ignore_discount',
  ];
  const numericFields = new Set([
    'price', 'base_price', 'original_price', 'prep_time', 'ac_price', 'garden_price',
    'rooftop_price', 'terrace_price', 'home_delivery_price',
  ]);
  const booleanFields = new Set([
    'is_veg', 'is_available', 'dine_in', 'pickup', 'delivery', 'ac_enabled',
    'garden_enabled', 'rooftop_enabled', 'terrace_enabled', 'home_delivery_enabled',
    'ignore_tax', 'ignore_discount',
  ]);
  const textFields = new Set([
    'name', 'category', 'section', 'description', 'image', 'image_url', 'short_code',
    'short_code_2', 'choice', 'hsn_code',
  ]);

  for (const field of validFields) {
    if (input[field] === undefined) continue;

    if (numericFields.has(field)) {
      const value = input[field] === null || input[field] === '' ? null : Number(input[field]);
      allowed[field] = Number.isFinite(value) ? value : null;
    } else if (booleanFields.has(field)) {
      allowed[field] = typeof input[field] === 'boolean' ? input[field] : null;
    } else if (textFields.has(field)) {
      const value = input[field] === null ? '' : String(input[field]).trim();
      allowed[field] = value || null;
    } else {
      allowed[field] = input[field];
    }
  }

  if (allowed.category && !allowed.section) allowed.section = allowed.category;
  return allowed;
}

export async function GET(req: Request) {
  try {
    const authorized = (await isStaffAuthorized(req)) || (await isOwnerAuthorized(req));
    if (!authorized) return NextResponse.json({ success: false, message: 'Unauthorized' }, { status: 401 });
    const { data, error } = await getSupabaseAdmin().from('menu').select('*');
    if (error) throw error;
    const items = mergeMenu(data).map((i: any) => ({
      ...i,
      section: i.category,
      image_url: i.imageUrl || '/menu/placeholder.jpg',
      is_veg: i.isVeg,
      is_available: i.is_available !== false,
    }));
    return NextResponse.json({ success: true, items }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err: any) {
    console.error('Menu GET API error:', err);
    return errorResponse(err);
  }
}



// Writes tolerate older table layouts: unknown columns are dropped and retried, and a
// missing id default falls back to max(id)+1. Throws only when it truly cannot save.
async function resilientWrite(
  sb: any,
  mode: 'insert' | 'update',
  payload: any,
  rowId?: any,
  knownColumns?: readonly string[],
): Promise<void> {
  let body: any = knownColumns
    ? Object.fromEntries(Object.entries(payload).filter(([key]) => knownColumns.includes(key)))
    : { ...payload };
  let lastError: any = null;
  for (let attempt = 0; attempt < 50; attempt++) {
    const q = mode === 'insert' ? sb.from('menu').insert([body]) : sb.from('menu').update(body).eq('id', rowId);
    const { error } = await q;
    if (!error) return;
    lastError = error;
    const msg = String(error.message || '');
    const col =
      msg.match(/Could not find the '([a-z0-9_]+)' column of 'menu'/i)?.[1] ||
      msg.match(/'([a-z0-9_]+)' column/i)?.[1] ||
      msg.match(/column "?([a-z0-9_]+)"? of relation/i)?.[1] ||
      msg.match(/column menu\.([a-z0-9_]+) does not exist/i)?.[1];
    if (col && col in body && col !== 'name' && col !== 'price') { delete body[col]; continue; }
    if (mode === 'insert' && /null value in column "id"/i.test(msg)) {
      const { data } = await sb.from('menu').select('id').order('id', { ascending: false }).limit(1);
      const last = Number(data?.[0]?.id);
      body.id = Number.isFinite(last) ? last + 1 : 1;
      continue;
    }
    throw error;
  }
  throw lastError || new Error('Could not save menu item');
}

async function findRow(sb: any, cleanId: string): Promise<any | null> {
  if (/^\d+$/.test(cleanId) || /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(cleanId)) {
    const { data, error } = await sb.from('menu').select('*').eq('id', cleanId).limit(1);
    if (error) throw error;
    if (data && data[0]) return data[0];
  }
  const def: any = BRAND.useSampleMenu ? DEFAULT_MENU_ITEMS.find((d: any) => String(d.id) === cleanId) : null;
  if (def) {
    const { data, error } = await sb.from('menu').select('*').eq('name', def.name).limit(1);
    if (error) throw error;
    if (data && data[0]) return data[0];
  }
  return null;
}

async function handleMutation(req: Request, action: string, id?: any, data?: any) {
  if (!action || !['insert', 'update', 'delete'].includes(action)) {
    return errorResponse(new Error('Invalid or missing action. Must be insert, update, or delete.'), 400);
  }

  if (action === 'insert') {
    const sanitized = normalizeMenuData(data);
    if (Object.keys(sanitized).length === 0 || !sanitized.name || typeof sanitized.price !== 'number') {
      return errorResponse(new Error('Valid name and numeric price are required for menu item.'), 400);
    }
    await resilientWrite(getSupabaseAdmin(), 'insert', sanitized);
  } else if (action === 'update') {
    const cleanId = String(id || '').trim();
    if (!cleanId) return errorResponse(new Error('Invalid menu item ID'), 400);
    const sanitized = normalizeMenuData(data);
    if (Object.keys(sanitized).length === 0) {
      return errorResponse(new Error('No valid menu fields provided to update.'), 400);
    }
    const sb = getSupabaseAdmin();
    const row = await findRow(sb, cleanId);
    if (row) {
      await resilientWrite(sb, 'update', sanitized, row.id, Object.keys(row));
    } else {
      const def: any = BRAND.useSampleMenu ? DEFAULT_MENU_ITEMS.find((d: any) => String(d.id) === cleanId) : null;
      if (!def) return errorResponse(new Error('Item not found'), 404);
      await resilientWrite(sb, 'insert', {
        name: def.name, price: def.price, category: def.category, section: def.category,
        is_veg: def.isVeg, image_url: def.imageUrl, is_available: true,
        ...sanitized,
      });
    }
  } else if (action === 'delete') {
    const cleanId = String(id || '').trim();
    if (!cleanId) return errorResponse(new Error('Invalid menu item ID'), 400);
    const sb = getSupabaseAdmin();
    const row = await findRow(sb, cleanId);
    const def: any = BRAND.useSampleMenu
      ? DEFAULT_MENU_ITEMS.find((d: any) =>
          String(d.id) === cleanId || (row && String(d.name).toLowerCase().trim() === String(row.name || '').toLowerCase().trim()))
      : null;
    if (row) {
      const { error } = await sb.from('menu').delete().eq('id', row.id);
      if (error) throw error;
    }
    if (def) {
      await resilientWrite(sb, 'insert', {
        name: def.name, price: def.price, category: def.category, section: def.category,
        is_veg: def.isVeg, image_url: def.imageUrl, is_available: false,
      });
    }
  }

  return NextResponse.json({ success: true });
}

export async function POST(req: Request) {
  try {
    // Defense-in-depth authorization check
    const authorized = (await isStaffAuthorized(req)) || (await isOwnerAuthorized(req));
    if (!authorized) {
      return errorResponse(new Error('Unauthorized staff access'), 401);
    }

    const body = await req.json();
    const { action, id, data } = body;

    return await handleMutation(req, action, id, data);
  } catch (err: any) {
    console.error('Menu POST API error:', err);
    return errorResponse(err);
  }
}

async function authorized(req: Request): Promise<boolean> {
  return (await isStaffAuthorized(req)) || (await isOwnerAuthorized(req));
}

export async function PUT(req: Request) {
  try {
    if (!(await authorized(req))) return NextResponse.json({ success: false, message: 'Unauthorized' }, { status: 401 });
    const body = await req.json();
    return await handleMutation(req, 'update', body.id, body.data ?? body);
  } catch (err: any) {
    console.error('Menu PUT API error:', err);
    return errorResponse(err);
  }
}

export async function PATCH(req: Request) {
  try {
    if (!(await authorized(req))) return NextResponse.json({ success: false, message: 'Unauthorized' }, { status: 401 });
    const body = await req.json();
    return await handleMutation(req, 'update', body.id, body.data ?? body);
  } catch (err: any) {
    console.error('Menu PATCH API error:', err);
    return errorResponse(err);
  }
}

export async function DELETE(req: Request) {
  try {
    if (!(await authorized(req))) return NextResponse.json({ success: false, message: 'Unauthorized' }, { status: 401 });
    const url = new URL(req.url);
    const id = url.searchParams.get('id') || (await req.json().catch(() => ({}))).id;
    return await handleMutation(req, 'delete', id);
  } catch (err: any) {
    console.error('Menu DELETE API error:', err);
    return errorResponse(err);
  }
}
