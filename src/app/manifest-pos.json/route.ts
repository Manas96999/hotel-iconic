import { NextResponse } from 'next/server';
import { BRAND } from '@/lib/brand';

export function GET() {
  return NextResponse.json(
    {
      name: `${BRAND.shortName} POS`,
      short_name: `${BRAND.shortName} POS`,
      description: `${BRAND.name} Cashier Billing Terminal & POS`,
      start_url: '/pos',
      id: '/pos',
      scope: '/pos',
      display: 'standalone',
      background_color: '#18181b',
      theme_color: '#18181b',
      orientation: 'any',
      icons: [
        { src: '/icons/icon-pos-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
        { src: '/icons/icon-pos-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      ],
    },
    { headers: { 'Content-Type': 'application/manifest+json; charset=utf-8' } }
  );
}
