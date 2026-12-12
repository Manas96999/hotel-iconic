import { NextResponse } from 'next/server';
import { BRAND } from '@/lib/brand';

export function GET() {
  return NextResponse.json(
    {
      name: `${BRAND.shortName} Owner`,
      short_name: `${BRAND.shortName} Owner`,
      description: `${BRAND.name} - Owner & Merchant Analytics Backoffice`,
      start_url: '/admin/dashboard',
      id: '/admin/dashboard',
      scope: '/admin',
      display: 'standalone',
      background_color: '#14120E',
      theme_color: '#14120E',
      orientation: 'any',
      icons: [
        { src: '/icons/icon-owner-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
        { src: '/icons/icon-owner-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      ],
    },
    { headers: { 'Content-Type': 'application/manifest+json; charset=utf-8' } }
  );
}
