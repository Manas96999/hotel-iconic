import { BRAND } from '@/lib/brand';
import { DEFAULT_MENU_ITEMS } from '@/lib/defaultMenu';

/**
 * Single source of truth for the menu. DEFAULT_MENU_ITEMS is the base; rows in the
 * Supabase `menu` table are an OVERLAY (override by id or name, is_available=false
 * hides, new rows are added). Legacy sample rows without an `is_available` column
 * value are ignored so they can never replace or misprice the real menu.
 */
import { inferIsVeg } from '@/lib/inferVeg';
export { inferIsVeg };

export function generateShortCode(name: string): string {
  return String(name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => word.replace(/[^a-zA-Z0-9]/g, '').charAt(0))
    .join('')
    .toLowerCase();
}

export function mergeMenu(dbRows: any[] | null | undefined): any[] {
  const base: any[] = BRAND.useSampleMenu
    ? DEFAULT_MENU_ITEMS.map((i: any) => ({
        ...i,
        short_code: i.short_code || generateShortCode(i.name),
      }))
    : [];
  if (!Array.isArray(dbRows) || dbRows.length === 0) return base;

  const byId = new Map<string, number>();
  const byName = new Map<string, number>();
  base.forEach((it, idx) => {
    byId.set(String(it.id), idx);
    byName.set(String(it.name).toLowerCase().trim(), idx);
  });

  for (const row of dbRows) {
    if (!row || typeof row.is_available !== 'boolean') continue; // legacy/sample row
    const name = String(row.name || '').trim();
    const price = Number(row.base_price ?? row.price);
    if (!name || !Number.isFinite(price) || price < 0) continue;
    const choice = row.choice || (row.is_veg === false ? 'Non-Veg' : 'Veg');
    const norm = {
      id: String(row.id),
      name,
      category: row.category || row.section || 'General',
      price,
      base_price: row.base_price ?? price,
      isVeg: choice === 'Veg'
        ? true
        : choice === 'Non-Veg' || choice === 'Egg'
          ? false
          : typeof (row.is_veg ?? row.isVeg) === 'boolean'
            ? (row.is_veg ?? row.isVeg)
            : undefined,
      imageUrl: row.image_url || row.image || undefined,
      is_available: row.is_available,
      description: row.description,
      short_code: row.short_code || generateShortCode(name),
      short_code_2: row.short_code_2 || undefined,
      choice,
      dine_in: row.dine_in !== false,
      pickup: row.pickup !== false,
      delivery: row.delivery !== false,
      ac_price: row.ac_price ?? undefined,
      garden_price: row.garden_price ?? undefined,
      rooftop_price: row.rooftop_price ?? undefined,
      terrace_price: row.terrace_price ?? undefined,
      home_delivery_price: row.home_delivery_price ?? undefined,
      ac_enabled: row.ac_enabled === true,
      garden_enabled: row.garden_enabled === true,
      rooftop_enabled: row.rooftop_enabled === true,
      terrace_enabled: row.terrace_enabled === true,
      home_delivery_enabled: row.home_delivery_enabled === true,
      hsn_code: row.hsn_code || '',
      ignore_tax: row.ignore_tax === true,
      ignore_discount: row.ignore_discount === true,
    };
    // Safety net: a mistakenly 'veg' row whose name is plainly non-veg is treated as non-veg
    if (norm.isVeg === true && !inferIsVeg(name, '') && !/\bveg\b/i.test(name.replace(/non[\s-]?veg/i, ''))) norm.isVeg = false;
    const idx = byId.get(norm.id) ?? byName.get(name.toLowerCase());
    if (idx !== undefined) {
      const cur = base[idx];
      base[idx] = {
        ...cur,
        ...norm,
        isVeg: norm.isVeg ?? cur.isVeg,
        imageUrl: norm.imageUrl ?? cur.imageUrl,
        id: cur.id,
      };
    } else {
      if (norm.isVeg === undefined) norm.isVeg = inferIsVeg(name, String(norm.category));
      base.push(norm);
    }
  }
  return base;
}
