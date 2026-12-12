import { NextResponse } from 'next/server';
import { BRAND } from '@/lib/brand';

export function GET() {
  return NextResponse.json(
    {
      name: `${BRAND.shortName} Captain`,
      short_name: `${BRAND.shortName} Captain`,
      description: `${BRAND.name} Waiter & Captain Ordering App`,
      start_url: '/captain',
      id: '/captain',
      scope: '/captain',
      display: 'standalone',
      background_color: '#0f172a',
      theme_color: '#0f172a',
      orientation: 'portrait',
      icons: [
        { src: '/icons/icon-captain-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
        { src: '/icons/icon-captain-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      ],
    },
    { headers: { 'Content-Type': 'application/manifest+json; charset=utf-8' } }
  );
}
