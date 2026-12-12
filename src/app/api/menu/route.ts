import { NextResponse } from 'next/server';
import { BRAND } from '@/lib/brand';
import { DEFAULT_MENU_ITEMS } from '@/lib/defaultMenu';
import { mergeMenu } from '@/lib/menuSource';
import { runWithFastTimeout } from '@/lib/supabaseBreaker';
import { getSupabaseAdmin } from '@/lib/serverSupabase';


export async function GET() {
  const fallback = BRAND.useSampleMenu ? DEFAULT_MENU_ITEMS : [];
  const menu = await runWithFastTimeout(
    async () => {
      const { data, error } = await getSupabaseAdmin().from('menu').select('*');
      if (error) return fallback;
      return mergeMenu(data).filter((i: any) => i.is_available !== false);
    },
    () => fallback,
    600
  );

  return NextResponse.json(
    { success: true, count: menu.length, menu },
    {
      status: 200,
      headers: {
        'Cache-Control': 'public, max-age=5, s-maxage=10, stale-while-revalidate=20',
      },
    }
  );
}
