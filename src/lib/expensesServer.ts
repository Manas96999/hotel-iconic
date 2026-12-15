import { readState, updateState } from '@/lib/appState';

export const EXPENSES_KEY = 'daily_expenses';

export interface DailyExpenseEntry {
  id: string;
  date: string; // YYYY-MM-DD (business date)
  title: string;
  category: string;
  type: 'EXPENSE' | 'WITHDRAWAL';
  mode: 'CASH' | 'UPI';
  amount: number;
  notes?: string;
  created_at: string;
}

export interface ExpensesSummary {
  cashExpense: number;
  upiExpense: number;
  cashWithdrawal: number;
  upiWithdrawal: number;
  totalCashOut: number;
  totalUpiOut: number;
  totalOut: number;
}

export async function readAllExpenses(): Promise<DailyExpenseEntry[]> {
  try {
    const state = await readState<{ list: DailyExpenseEntry[] }>(EXPENSES_KEY);
    if (state && Array.isArray(state.value?.list)) {
      return [...state.value.list].sort((a, b) =>
        String(b.created_at || b.date).localeCompare(String(a.created_at || a.date)),
      );
    }
  } catch (error: any) {
    const message = String(error?.message || '');
    if (!message.includes('public.app_state') && !message.includes('app_state') && !message.includes('schema cache')) {
      throw error;
    }
  }
  return [];
}

export function summarizeExpenses(entries: DailyExpenseEntry[]): ExpensesSummary {
  let cashExpense = 0;
  let upiExpense = 0;
  let cashWithdrawal = 0;
  let upiWithdrawal = 0;

  for (const e of entries) {
    const amt = Math.max(0, Number(e.amount) || 0);
    if (e.type === 'WITHDRAWAL') {
      if (e.mode === 'UPI') upiWithdrawal += amt;
      else cashWithdrawal += amt;
    } else {
      if (e.mode === 'UPI') upiExpense += amt;
      else cashExpense += amt;
    }
  }

  return {
    cashExpense,
    upiExpense,
    cashWithdrawal,
    upiWithdrawal,
    totalCashOut: cashExpense + cashWithdrawal,
    totalUpiOut: upiExpense + upiWithdrawal,
    totalOut: cashExpense + cashWithdrawal + upiExpense + upiWithdrawal,
  };
}

export async function addExpenseEntry(entry: DailyExpenseEntry): Promise<DailyExpenseEntry[]> {
  return updateState<{ list: DailyExpenseEntry[] }, DailyExpenseEntry[]>(
    EXPENSES_KEY,
    () => ({ list: [] }),
    (val) => {
      const list = Array.isArray(val.list) ? val.list : [];
      val.list = [entry, ...list].slice(0, 5000);
      return val.list;
    },
  );
}

export async function deleteExpenseEntry(id: string): Promise<boolean> {
  return updateState<{ list: DailyExpenseEntry[] }, boolean>(
    EXPENSES_KEY,
    () => ({ list: [] }),
    (val) => {
      const list = Array.isArray(val.list) ? val.list : [];
      const next = list.filter((item) => item.id !== id);
      if (next.length === list.length) return false;
      val.list = next;
      return true;
    },
  );
}
