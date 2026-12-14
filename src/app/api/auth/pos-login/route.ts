import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import {
  checkRateLimit,
  recordFailedAttempt,
  resetLoginAttempts,
  verifyOwnerCredentialsAsync,
  createPosToken,
} from '@/lib/ownerAuth';

function getClientIp(req: NextRequest): string {
  return req.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
    || req.headers.get('x-real-ip')?.trim()
    || '127.0.0.1';
}

export async function POST(req: NextRequest) {
  const ip = getClientIp(req);
  const rateLimit = await checkRateLimit(ip);
  if (!rateLimit.allowed) {
    return NextResponse.json({ error: 'Too many failed login attempts. Please wait before trying again.' }, {
      status: 429,
      headers: { 'Retry-After': String(rateLimit.retryAfterSeconds || 900) },
    });
  }

  try {
    const body = await req.json();
    const email = String(body.email || '').trim();
    const password = String(body.password || '');
    if (!email || !password) return NextResponse.json({ error: 'Email and password are required.' }, { status: 400 });

    if (!(await verifyOwnerCredentialsAsync(email, password))) {
      const failure = await recordFailedAttempt(ip);
      return NextResponse.json({ error: failure.locked
        ? 'Too many failed attempts. POS login is temporarily locked.'
        : `Invalid credentials. ${failure.remainingAttempts} attempt(s) remaining.` }, { status: failure.locked ? 429 : 401 });
    }

    await resetLoginAttempts(ip);
    const maxAge = body.rememberMe === false ? 12 * 60 * 60 : 30 * 24 * 60 * 60;
    const token = await createPosToken(email, maxAge);
    const response = NextResponse.json({ success: true });
    response.cookies.set('pos_session', token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production' && !req.url.includes('localhost') && !req.url.includes('127.0.0.1'),
      sameSite: 'lax',
      maxAge,
      path: '/',
    });
    return response;
  } catch {
    return NextResponse.json({ error: 'Server error processing POS login.' }, { status: 500 });
  }
}
