import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

export async function POST(req: NextRequest) {
  const response = NextResponse.json({ success: true });
  response.cookies.set('pos_session', '', {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production' && !req.url.includes('localhost') && !req.url.includes('127.0.0.1'),
    sameSite: 'lax',
    maxAge: 0,
    path: '/',
  });
  return response;
}
