// Full data backup (orders, menu, app state incl. inventory / invoice counter / audit log, non-secret hotel settings).
import { BRAND } from '@/lib/brand';
import { getSupabaseAdmin } from '@/lib/serverSupabase';
import { fetchAllRows } from '@/lib/paged';

const SECRET_KEY_RE = /pass|secret|hash|token|salt/i;

export async function buildBackup() {
  const supabase = getSupabaseAdmin();
  const orders = await fetchAllRows(() => supabase.from('orders').select('*').order('id', { ascending: true }));
  const menu = await fetchAllRows(() => supabase.from('menu').select('*').order('id', { ascending: true }));
  const appState = await fetchAllRows(() => supabase.from('app_state').select('*').order('key', { ascending: true }));
  let settings: any[] = [];
  try {
    const rows = await fetchAllRows(() => supabase.from('hotel_settings').select('*'));
    // never put credentials in a backup file
    settings = rows.map((r: any) => Object.fromEntries(Object.entries(r).filter(([k]) => !SECRET_KEY_RE.test(k))));
  } catch {}
  return {
    meta: { app: BRAND.slug, version: 1, created_at: new Date().toISOString(), counts: { orders: orders.length, menu: menu.length, app_state: appState.length } },
    orders, menu, app_state: appState, hotel_settings: settings,
  };
}
