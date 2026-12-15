import { NextResponse } from 'next/server';
import { isStaffAuthorized } from '@/lib/staffAuth';
import { isOwnerAuthorized } from '@/lib/ownerAuth';
import { loadBilling } from '@/lib/billingServer';
import { businessDate } from '@/lib/businessDay';
import {
  DailyExpenseEntry,
  addExpenseEntry,
  deleteExpenseEntry,
  readAllExpenses,
  summarizeExpenses,
} from '@/lib/expensesServer';

export async function GET(req: Request) {
  try {
    const authorized = (await isStaffAuthorized(req)) || (await isOwnerAuthorized(req));
    if (!authorized) {
      return NextResponse.json({ success: false, message: 'Unauthorized' }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const dayStartHour = (await loadBilling()).dayStartHour;
    const selectedDate = searchParams.get('date') || businessDate(new Date(), dayStartHour);
    const includeAll = searchParams.get('all') === 'true';

    const allEntries = await readAllExpenses();
    const dateEntries = allEntries.filter((e) => e.date === selectedDate);
    const entries = includeAll ? allEntries : dateEntries;

    return NextResponse.json({
      success: true,
      date: selectedDate,
      entries,
      summary: summarizeExpenses(dateEntries),
      allSummary: summarizeExpenses(allEntries),
    });
  } catch (err: any) {
    return NextResponse.json({ success: false, message: err?.message || 'Failed to load expenses' }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const authorized = (await isStaffAuthorized(req)) || (await isOwnerAuthorized(req));
    if (!authorized) {
      return NextResponse.json({ success: false, message: 'Unauthorized' }, { status: 401 });
    }

    const body = await req.json();
    const dayStartHour = (await loadBilling()).dayStartHour;
    const date = String(body.date || businessDate(new Date(), dayStartHour)).slice(0, 10);
    const title = String(body.title || '').trim().slice(0, 120);
    const category = String(body.category || 'Other').trim().slice(0, 60);
    const type: 'EXPENSE' | 'WITHDRAWAL' = body.type === 'WITHDRAWAL' ? 'WITHDRAWAL' : 'EXPENSE';
    const mode: 'CASH' | 'UPI' = body.mode === 'UPI' ? 'UPI' : 'CASH';
    const amount = Number(body.amount);
    const notes = String(body.notes || '').trim().slice(0, 300);

    if (!title) {
      return NextResponse.json({ success: false, message: 'Please enter expense / withdrawal description' }, { status: 400 });
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      return NextResponse.json({ success: false, message: 'Please enter a valid positive amount' }, { status: 400 });
    }

    const entry: DailyExpenseEntry = {
      id: `EXP-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
      date,
      title,
      category,
      type,
      mode,
      amount: Math.round(amount * 100) / 100,
      notes: notes || undefined,
      created_at: new Date().toISOString(),
    };

    await addExpenseEntry(entry);
    return NextResponse.json({ success: true, entry });
  } catch (err: any) {
    return NextResponse.json({ success: false, message: err?.message || 'Failed to save expense' }, { status: 500 });
  }
}

export async function DELETE(req: Request) {
  try {
    const authorized = (await isStaffAuthorized(req)) || (await isOwnerAuthorized(req));
    if (!authorized) {
      return NextResponse.json({ success: false, message: 'Unauthorized' }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    let id = searchParams.get('id') || '';
    if (!id) {
      try {
        const body = await req.json();
        id = String(body?.id || '');
      } catch {}
    }
    if (!id) {
      return NextResponse.json({ success: false, message: 'Expense ID is required' }, { status: 400 });
    }

    const deleted = await deleteExpenseEntry(id);
    if (!deleted) {
      return NextResponse.json({ success: false, message: 'Expense entry not found' }, { status: 404 });
    }

    return NextResponse.json({ success: true });
  } catch (err: any) {
    return NextResponse.json({ success: false, message: err?.message || 'Failed to delete expense' }, { status: 500 });
  }
}
