import { NextResponse } from 'next/server';
import { BRAND } from '@/lib/brand';

export function GET() {
  return NextResponse.json(
    {
      name: `${BRAND.name} — Digital Restaurant & POS`,
      short_name: BRAND.shortName,
      description: `${BRAND.name} 360° Digital Restaurant System — Captain Ordering, Cashier Billing, Kitchen KDS, Inventory & Payroll`,
      start_url: '/',
      id: '/',
      scope: '/',
      display: 'standalone',
      background_color: '#09090b',
      theme_color: '#09090b',
      orientation: 'portrait-primary',
      prefer_related_applications: false,
      icons: [
        { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
        { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
        { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
      ],
      shortcuts: [
        {
          name: 'Captain Ordering Portal',
          short_name: 'Captain',
          description: 'Floor order punch & KOT generation',
          url: '/captain',
          icons: [{ src: '/icons/icon-192.png', sizes: '192x192' }],
        },
        {
          name: 'Attendo & Payroll Engine',
          short_name: 'Attendo',
          description: 'Staff attendance & salary register',
          url: '/admin/attendo',
          icons: [{ src: '/icons/icon-192.png', sizes: '192x192' }],
        },
        {
          name: 'Cashier & Billing Desk',
          short_name: 'Cashier',
          description: 'Table settlement & thermal printing',
          url: '/cashier',
          icons: [{ src: '/icons/icon-192.png', sizes: '192x192' }],
        },
        {
          name: 'Kitchen Display System (KDS)',
          short_name: 'Kitchen',
          description: 'Live chef screen with voice alerts',
          url: '/kitchen',
          icons: [{ src: '/icons/icon-192.png', sizes: '192x192' }],
        },
      ],
      categories: ['food', 'business', 'productivity'],
    },
    { headers: { 'Content-Type': 'application/manifest+json; charset=utf-8' } }
  );
}
