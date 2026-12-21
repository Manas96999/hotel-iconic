import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import {
  isOwnerAuthorized,
  fetchDynamicStationCredentials,
  saveDynamicStationCredentials,
} from '@/lib/ownerAuth';

export async function GET(req: NextRequest) {
  if (!(await isOwnerAuthorized(req))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const station = await fetchDynamicStationCredentials(true);
  return NextResponse.json({
    success: true,
    posEmail: station?.posEmail || '',
    hasPosPassword: Boolean(station?.posPassword),
    hasCaptainPassword: Boolean(station?.captainPassword),
  });
}

export async function POST(req: NextRequest) {
  if (!(await isOwnerAuthorized(req))) {
    return NextResponse.json(
      { error: 'Unauthorized: Owner login required.' },
      { status: 401 }
    );
  }

  try {
    const body = await req.json();
    const updates: {
      posEmail?: string | null;
      posPassword?: string | null;
      captainPassword?: string | null;
    } = {};

    if (body.posEmail !== undefined) {
      const cleanEmail = String(body.posEmail || '').trim().toLowerCase();
      if (cleanEmail && (!cleanEmail.includes('@') || cleanEmail.length < 5)) {
        return NextResponse.json({ error: 'Please enter a valid POS email/username.' }, { status: 400 });
      }
      updates.posEmail = cleanEmail || null;
    }

    if (body.posPassword !== undefined) {
      const cleanPosPwd = String(body.posPassword || '').trim();
      if (cleanPosPwd && cleanPosPwd.length < 4) {
        return NextResponse.json({ error: 'POS password must be at least 4 characters.' }, { status: 400 });
      }
      if (cleanPosPwd || body.clearPosPassword === true) {
        updates.posPassword = cleanPosPwd || null;
      }
    }

    if (body.captainPassword !== undefined) {
      const cleanCapPwd = String(body.captainPassword || '').trim();
      if (cleanCapPwd && cleanCapPwd.length < 4) {
        return NextResponse.json({ error: 'Captain PIN/password must be at least 4 characters.' }, { status: 400 });
      }
      if (cleanCapPwd || body.clearCaptainPassword === true) {
        updates.captainPassword = cleanCapPwd || null;
      }
    }

    const saved = await saveDynamicStationCredentials(updates);
    return NextResponse.json({
      success: true,
      message: 'POS & Captain credentials updated.',
      posEmail: saved.posEmail || '',
      hasPosPassword: Boolean(saved.posPassword),
      hasCaptainPassword: Boolean(saved.captainPassword),
    });
  } catch (error: any) {
    return NextResponse.json(
      { error: error?.message || 'Failed to update station credentials.' },
      { status: 500 }
    );
  }
}
