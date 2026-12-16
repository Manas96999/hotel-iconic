"use client";

import React, { useEffect, useMemo, useState } from "react";
import { AlertTriangle, ArrowLeft, ArrowRight, Banknote, CalendarDays, Check, CheckCircle2, ClipboardList, CreditCard, Moon, Printer, ReceiptText, RefreshCw, Save, Smartphone, X } from "lucide-react";
import toast from "react-hot-toast";
import { useBilling } from "@/lib/useBilling";
import { businessDate } from "@/lib/businessDay";
import { DEFAULT_TABLE_SECTIONS, formatPosTableLabel, getSectionNameForTable, TableSection } from "@/lib/tableConfig";

type OrderBucket = { count: number; amount: number };
type OrderSummary = Record<string, OrderBucket>;
type Denominations = Record<'500' | '200' | '100' | '50' | '20' | '10' | 'coins', number>;
type CollectionStats = {
  totalBills: number; grossSales: number; netSales: number; totalTax: number; serviceCharge: number;
  systemCash: number; systemUpi: number; systemOther: number; orderSummary: OrderSummary;
  paymentDetails: { cash: number; upi: number; card: number; other: number };
  loggedCashExpense?: number; loggedCashWithdrawal?: number; loggedUpiExpense?: number; loggedUpiWithdrawal?: number;
};
type Amounts = {
  previousBalance: number; expense: number; withdrawal: number; topUp: number; salesReturn: number;
  grossSales: number; netSales: number; tax: number; serviceCharge: number; totalBills: number;
  cash: number; upi: number; card: number; other: number;
};

const EMPTY_STATS: CollectionStats = {
  totalBills: 0, grossSales: 0, netSales: 0, totalTax: 0, serviceCharge: 0,
  systemCash: 0, systemUpi: 0, systemOther: 0,
  orderSummary: {}, paymentDetails: { cash: 0, upi: 0, card: 0, other: 0 },
};
const EMPTY_DENOMINATIONS: Denominations = { '500': 0, '200': 0, '100': 0, '50': 0, '20': 0, '10': 0, coins: 0 };
const ORDER_CATEGORIES: Array<[string, string]> = [
  ['success', 'Success Orders'], ['cancelled', 'Cancelled Orders'], ['complimentary', 'Complimentary Orders'],
  ['sales_return', 'Sales Return Orders'], ['online', 'Online Orders'], ['advance_invoice', 'Advance Order (Invoice)'], ['advance_memo', 'Advance Order (Memo)'],
];
const STEPS = ['Day End Overview', 'Cash Calculations', 'Finalize Day-End'];
const money = (value: number) => `₹${(Number(value) || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const amount = (value: unknown) => Math.max(0, Number(value) || 0);

export default function DailyCollectionPage() {
  const dayStartHour = useBilling().dayStartHour;
  const [date, setDate] = useState('');
  const [step, setStep] = useState(0);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savingDraft, setSavingDraft] = useState(false);
  const [data, setData] = useState<any>(null);
  const [sections, setSections] = useState<TableSection[]>(DEFAULT_TABLE_SECTIONS);
  const [manualEntry, setManualEntry] = useState(false);
  const [amounts, setAmounts] = useState<Amounts>({
    previousBalance: 0, expense: 0, withdrawal: 0, topUp: 0, salesReturn: 0,
    grossSales: 0, netSales: 0, tax: 0, serviceCharge: 0, totalBills: 0,
    cash: 0, upi: 0, card: 0, other: 0,
  });
  const [summary, setSummary] = useState<OrderSummary>({});
  const [denominations, setDenominations] = useState<Denominations>(EMPTY_DENOMINATIONS);
  const [cashCountMode, setCashCountMode] = useState<'denominations' | 'manual'>('denominations');
  const [physicalCash, setPhysicalCash] = useState(0);
  const [notes, setNotes] = useState('');
  const [selectedOrderCategory, setSelectedOrderCategory] = useState<string | null>(null);
  const [viewingReportId, setViewingReportId] = useState<string>('');

  useEffect(() => {
    if (!date) setDate(businessDate(new Date(), dayStartHour));
  }, [date, dayStartHour]);

  useEffect(() => {
    if (date) void loadCollection(date, viewingReportId);
  }, [date, viewingReportId]);

  const loadCollection = async (selectedDate: string, reportId = '') => {
    setLoading(true);
    try {
      const [response, billingRes] = await Promise.all([
        fetch(
          `/api/admin/day-close?date=${encodeURIComponent(selectedDate)}${reportId ? `&reportId=${encodeURIComponent(reportId)}` : ''}`,
          { cache: 'no-store' },
        ),
        fetch('/api/billing-settings', { cache: 'no-store' }).catch(() => null),
      ]);
      const [result, billingJson] = await Promise.all([
        response.json(),
        billingRes && billingRes.ok ? billingRes.json().catch(() => null) : null,
      ]);
      if (Array.isArray(billingJson?.tableSections) && billingJson.tableSections.length > 0) {
        setSections(billingJson.tableSections);
      }
      if (!response.ok || !result.success) throw new Error(result.message || 'Could not load daily collection');
      setData(result);
      const stats: CollectionStats = result.liveStats || EMPTY_STATS;
      const report = result.closedReport;
      const savedEntry = report || result.draft;
      const prior = result.previousReport;
      const carriedPrevCash = Number(result.carryForwardCash ?? prior?.expected_cash ?? prior?.final_cash_balance ?? 0);
      setManualEntry(savedEntry?.manual_entry === true);
      setAmounts({
        previousBalance: Number(savedEntry?.previous_day_balance ?? savedEntry?.opening_float ?? carriedPrevCash),
        expense: Number(savedEntry?.cash_expense ?? savedEntry?.cash_drops ?? stats.loggedCashExpense ?? 0),
        withdrawal: Number(savedEntry?.cash_withdrawal ?? stats.loggedCashWithdrawal ?? 0),
        topUp: Number(savedEntry?.cash_top_up ?? 0),
        salesReturn: Number(savedEntry?.cash_sales_return ?? 0),
        grossSales: Number(savedEntry?.gross_sales ?? stats.grossSales),
        netSales: Number(savedEntry?.net_sales ?? stats.netSales),
        tax: Number(savedEntry?.total_tax ?? stats.totalTax),
        serviceCharge: Number(savedEntry?.service_charge ?? stats.serviceCharge),
        totalBills: Number(savedEntry?.total_bills ?? stats.totalBills),
        cash: Number(savedEntry?.system_cash ?? stats.systemCash),
        upi: Number(savedEntry?.system_upi ?? stats.systemUpi),
        card: Number(savedEntry?.payment_details?.card ?? savedEntry?.final_card_total ?? 0),
        other: Number(savedEntry?.system_other ?? stats.systemOther),
      });
      setSummary(savedEntry?.order_summary || stats.orderSummary || {});
      const savedDenominations = savedEntry?.denominations;
      setDenominations(savedDenominations ? { ...EMPTY_DENOMINATIONS, ...savedDenominations } : EMPTY_DENOMINATIONS);
      setPhysicalCash(Number(savedEntry?.physical_cash || 0));
      const hasSavedDenominations = savedDenominations && Object.values(savedDenominations).some((count: any) => Number(count) > 0);
      setCashCountMode(savedEntry?.cash_count_mode === 'manual' ? 'manual' : hasSavedDenominations ? 'denominations' : savedEntry?.physical_cash ? 'manual' : 'denominations');
      setNotes(String(savedEntry?.notes || ''));
      setStep(0);
    } catch (error: any) {
      toast.error(error.message || 'Could not load daily collection');
    } finally {
      setLoading(false);
    }
  };

  const stats: CollectionStats = data?.liveStats || EMPTY_STATS;
  const denominationTotal = useMemo(() => Object.entries(denominations).reduce((sum, [key, count]) => sum + (key === 'coins' ? 1 : Number(key)) * amount(count), 0), [denominations]);
  const expectedCash = amounts.previousBalance + (manualEntry ? amounts.cash : stats.systemCash) + amounts.topUp - amounts.expense - amounts.withdrawal - amounts.salesReturn;
  const countedCash = cashCountMode === 'denominations' ? denominationTotal : physicalCash;
  const variance = countedCash - expectedCash;
  const effectiveCash = manualEntry ? amounts.cash : stats.systemCash;
  const effectiveUpi = manualEntry ? amounts.upi : stats.systemUpi;
  const effectiveOther = manualEntry ? amounts.other : stats.systemOther;
  const effectiveGross = manualEntry ? amounts.grossSales : stats.grossSales;
  const effectiveNet = manualEntry ? amounts.netSales : stats.netSales;
  const effectiveTax = manualEntry ? amounts.tax : stats.totalTax;
  const effectiveServiceCharge = manualEntry ? amounts.serviceCharge : stats.serviceCharge;
  const effectiveBills = manualEntry ? amounts.totalBills : stats.totalBills;
  const closedReport = data?.closedReport;

  const setAmount = (key: keyof Amounts, value: string) => {
    setAmounts(current => ({ ...current, [key]: Number(value) || 0 }));
  };

  const setOrderSummary = (key: string, field: keyof OrderBucket, value: string) => {
    setSummary(current => ({
      ...current,
      [key]: { ...(current[key] || { count: 0, amount: 0 }), [field]: Math.max(0, Number(value) || 0) },
    }));
  };

  const setDenomination = (key: keyof Denominations, value: string) => {
    setDenominations(current => ({ ...current, [key]: Math.max(0, Math.floor(Number(value) || 0)) }));
    if (cashCountMode === 'denominations') setPhysicalCash(0);
  };

  const saveCollection = async () => {
    if (!data || !date) return;
    setSaving(true);
    try {
      const orderSummary = Object.fromEntries(ORDER_CATEGORIES.map(([key]) => [key, summary[key] || { count: 0, amount: 0 }]));
      const response = await fetch('/api/admin/day-close', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          date,
          closed_by: 'Admin Daily Collection',
          opening_float: amounts.previousBalance,
          previous_day_balance: amounts.previousBalance,
          cash_expense: amounts.expense,
          cash_withdrawal: amounts.withdrawal,
          cash_top_up: amounts.topUp,
          cash_sales_return: amounts.salesReturn,
          system_cash: effectiveCash,
          system_upi: effectiveUpi,
          system_other: effectiveOther,
          gross_sales: effectiveGross,
          net_sales: effectiveNet,
          total_tax: effectiveTax,
          service_charge: effectiveServiceCharge,
          total_bills: effectiveBills,
          cash_drops: amounts.expense,
          final_card_total: amounts.card,
          physical_cash: countedCash,
          denominations,
          notes,
          manual_entry: manualEntry,
          order_summary: orderSummary,
          payment_details: { cash: effectiveCash, upi: effectiveUpi, card: amounts.card, other: effectiveOther },
          ...(viewingReportId ? { update_report_id: viewingReportId, start_fresh_day: false } : { start_fresh_day: true }),
        }),
      });
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.message || 'Could not save daily collection');
      toast.success(viewingReportId ? 'Closed report updated' : 'Day closed & new day started fresh at ₹0!');
      setViewingReportId('');
      await loadCollection(date, '');
    } catch (error: any) {
      toast.error(error.message || 'Could not save daily collection');
    } finally {
      setSaving(false);
    }
  };

  const saveDraft = async () => {
    if (!data || !date) return;
    setSavingDraft(true);
    try {
      const orderSummary = Object.fromEntries(ORDER_CATEGORIES.map(([key]) => [key, summary[key] || { count: 0, amount: 0 }]));
      const response = await fetch('/api/admin/day-close', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'save_draft',
          date,
          opening_float: amounts.previousBalance,
          previous_day_balance: amounts.previousBalance,
          cash_expense: amounts.expense,
          cash_withdrawal: amounts.withdrawal,
          cash_top_up: amounts.topUp,
          cash_sales_return: amounts.salesReturn,
          system_cash: effectiveCash,
          system_upi: effectiveUpi,
          system_other: effectiveOther,
          gross_sales: effectiveGross,
          net_sales: effectiveNet,
          total_tax: effectiveTax,
          service_charge: effectiveServiceCharge,
          total_bills: effectiveBills,
          cash_drops: amounts.expense,
          final_card_total: amounts.card,
          physical_cash: countedCash,
          cash_count_mode: cashCountMode,
          denominations,
          notes,
          manual_entry: manualEntry,
          order_summary: orderSummary,
        }),
      });
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.message || 'Could not save daily collection draft');
      setData((current: any) => current ? { ...current, draft: result.draft } : current);
      toast.success('Draft saved. You can return to this date and continue later.');
    } catch (error: any) {
      toast.error(error.message || 'Could not save daily collection draft');
    } finally {
      setSavingDraft(false);
    }
  };

  const businessWindow = data?.businessWindow;
  const formatDateTime = (value?: string) => value ? new Date(value).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '';

  return (
    <div className="min-h-screen bg-slate-50 p-4 sm:p-6 lg:p-8 w-full max-w-full overflow-x-hidden">
      <div className="max-w-7xl mx-auto space-y-5">
        <div className="flex flex-col xl:flex-row xl:items-end xl:justify-between gap-4 print:hidden">
          <div>
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-amber-700"><Moon size={15} /> Finance & Day End</div>
            <h1 className="text-2xl sm:text-3xl font-black text-slate-950 mt-1">Daily Collection</h1>
            <p className="text-sm text-slate-500 mt-1">Sales summary, tender reconciliation, cash count and day-end report.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-2 bg-white border border-slate-200 rounded-xl px-3 py-2 text-sm font-bold text-slate-700">
              <CalendarDays size={17} className="text-slate-400" />
              <input type="date" value={date} onChange={e => { setViewingReportId(''); setDate(e.target.value); }} className="outline-none bg-transparent" />
            </label>
            <button onClick={() => date && loadCollection(date, viewingReportId)} disabled={loading || !date} className="flex items-center gap-2 px-3 py-2 rounded-xl border bg-white text-slate-700 font-bold text-sm disabled:opacity-50"><RefreshCw size={15} className={loading ? 'animate-spin' : ''} /> Refresh</button>
            <button onClick={() => window.print()} className="flex items-center gap-2 px-3 py-2 rounded-xl bg-slate-900 text-white font-bold text-sm"><Printer size={15} /> Print</button>
          </div>
        </div>

        {businessWindow && <div className="bg-blue-50 border border-blue-100 rounded-xl px-4 py-2.5 text-xs text-blue-900 flex flex-wrap items-center gap-x-5 gap-y-1">
          <span><b>Business date:</b> {date}</span><span><b>Window:</b> {formatDateTime(businessWindow.start)} – {formatDateTime(businessWindow.end)}</span>
          {data?.isFreshPostDayEndShift && <span className="text-emerald-800 font-bold">Fresh shift active (started after previous Day-End · Previous Expected Cash: {money(data?.carryForwardCash || 0)})</span>}
          {closedReport && <span className="text-emerald-800 font-bold">Saved {formatDateTime(closedReport.closed_at)} · {closedReport.status}</span>}
          {viewingReportId && <button type="button" onClick={() => setViewingReportId('')} className="ml-auto px-2.5 py-1 rounded-lg bg-slate-900 text-white font-bold text-[11px]">← Back to Current Active Shift</button>}
          {!closedReport && data?.draft && <span className="text-blue-800 font-bold">Draft saved {formatDateTime(data.draft.updated_at)} · not finalized</span>}
        </div>}

        <div className="bg-white p-2 rounded-2xl border border-slate-200 shadow-sm flex flex-col sm:flex-row gap-1 print:hidden">
          {STEPS.map((label, index) => <button key={label} onClick={() => setStep(index)} className={`flex-1 rounded-xl px-3 py-3 text-sm font-bold flex items-center justify-center gap-2 ${step === index ? 'bg-amber-600 text-white shadow-sm' : index < step ? 'text-emerald-700 hover:bg-emerald-50' : 'text-slate-500 hover:bg-slate-50'}`}>
            {index < step ? <CheckCircle2 size={17} /> : <span className={`w-5 h-5 rounded-full grid place-items-center text-[11px] ${step === index ? 'bg-white/20' : 'bg-slate-100'}`}>{index + 1}</span>}{label}
          </button>)}
        </div>

        {loading ? <div className="bg-white rounded-2xl border p-12 text-center text-slate-500">Loading daily collection…</div> : data ? <>
          {Number(data.openOrders) > 0 && <div className="flex items-start gap-3 bg-amber-50 border border-amber-200 text-amber-950 rounded-2xl p-4">
            <AlertTriangle size={19} className="mt-0.5 text-amber-700 shrink-0" /><div><b>{data.openOrders} open order{data.openOrders === 1 ? '' : 's'} still active</b><p className="text-xs mt-1">Check the cashier and kitchen screens before finalizing. Open bills are not counted as collected sales.</p></div>
          </div>}

          {step === 0 && <div className="space-y-5">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              {[
                ['Gross Sales', money(effectiveGross), ClipboardList, 'All completed bills'],
                ['Net Food Sales', money(effectiveNet), Banknote, 'After discounts'],
                ['GST / Tax', money(effectiveTax), ReceiptText, 'Collected tax'],
                ['Successful Bills', effectiveBills, CheckCircle2, 'Consolidated bills'],
              ].map(([label, value, Icon, caption]: any) => <div key={label} className="bg-white rounded-2xl p-4 border border-slate-200 shadow-sm">
                <div className="flex items-center justify-between"><span className="text-[11px] uppercase tracking-wider font-black text-slate-500">{label}</span><Icon size={17} className="text-amber-600" /></div>
                <div className="text-2xl font-black text-slate-950 mt-2">{typeof value === 'number' ? value : value}</div>
                <div className="text-xs text-slate-400 mt-1">{caption}</div>
              </div>)}
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-4">
                <div><h2 className="font-black text-slate-900">Day End Overview</h2><p className="text-xs text-slate-500 mt-1">System totals are loaded from completed orders. Enable manual entry to correct them, then use Save Draft to keep your changes before finalizing.</p></div>
                <div className="flex p-1 bg-slate-100 rounded-xl">
                  <button onClick={() => {
                    setManualEntry(false);
                    setSummary(stats.orderSummary || {});
                    setAmounts(current => ({ ...current, grossSales: stats.grossSales, netSales: stats.netSales, tax: stats.totalTax, serviceCharge: stats.serviceCharge, totalBills: stats.totalBills, cash: stats.systemCash, upi: stats.systemUpi, other: stats.systemOther }));
                  }} className={`px-3 py-2 text-xs font-bold rounded-lg ${!manualEntry ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500'}`}>Use System Totals</button>
                  <button onClick={() => setManualEntry(true)} className={`px-3 py-2 text-xs font-bold rounded-lg ${manualEntry ? 'bg-amber-500 text-white shadow-sm' : 'text-slate-500'}`}>Manual Entry</button>
                </div>
              </div>
              <div className="grid sm:grid-cols-2 xl:grid-cols-4 gap-3">
                {ORDER_CATEGORIES.map(([key, label]) => {
                  const bucket = summary[key] || { count: 0, amount: 0 };
                  return <div key={key} className="rounded-xl border border-slate-200 p-3 bg-slate-50/70">
                    <div className="flex items-start justify-between gap-2 min-h-8"><div className="text-xs font-bold text-slate-700">{label}</div><button type="button" onClick={() => setSelectedOrderCategory(key)} className="text-[10px] font-black text-blue-700 hover:underline whitespace-nowrap">View list</button></div>
                    <div className="grid grid-cols-2 gap-2 mt-2">
                      <label className="text-[10px] font-bold uppercase text-slate-500">Amount
                        <input type="number" min="0" step="0.01" value={bucket.amount} disabled={!manualEntry} onChange={e => setOrderSummary(key, 'amount', e.target.value)} className="mt-1 w-full rounded-lg border px-2 py-2 font-mono text-sm disabled:bg-white" />
                      </label>
                      <label className="text-[10px] font-bold uppercase text-slate-500">Orders
                        <input type="number" min="0" step="1" value={bucket.count} disabled={!manualEntry} onChange={e => setOrderSummary(key, 'count', e.target.value)} className="mt-1 w-full rounded-lg border px-2 py-2 font-mono text-sm disabled:bg-white" />
                      </label>
                    </div>
                  </div>;
                })}
              </div>
            </div>

            <div className="grid md:grid-cols-2 gap-4">
              <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5">
                <h2 className="font-black text-slate-900 mb-3">Sales & Tax Totals</h2>
                <div className="grid grid-cols-2 gap-3">
                  {([
                    ['Gross Sales', 'grossSales', amounts.grossSales, money(stats.grossSales)], ['Net Sales', 'netSales', amounts.netSales, money(stats.netSales)],
                    ['GST / Tax', 'tax', amounts.tax, money(stats.totalTax)], ['Service Charge', 'serviceCharge', amounts.serviceCharge, money(stats.serviceCharge)],
                    ['Total Bills', 'totalBills', amounts.totalBills, String(stats.totalBills)],
                  ] as Array<[string, keyof Amounts, number, string]>).map(([label, key, value, systemValue]) => <label key={key} className="text-xs font-bold text-slate-600">{label}<input type="number" min="0" step={key === 'totalBills' ? '1' : '0.01'} value={value} disabled={!manualEntry} onChange={e => setAmount(key, e.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2.5 font-mono font-bold disabled:bg-slate-50" /><span className="text-[10px] text-slate-400">System: {systemValue}</span></label>)}
                </div>
              </div>
              <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5">
                <h2 className="font-black text-slate-900 mb-3">Order Payment Details</h2>
                <div className="grid grid-cols-2 gap-3">
                  {([
                    ['Cash', 'cash', amounts.cash, stats.systemCash, Banknote], ['UPI', 'upi', amounts.upi, stats.systemUpi, Smartphone],
                    ['Card', 'card', amounts.card, 0, CreditCard], ['Other Tender', 'other', amounts.other, stats.systemOther, ClipboardList],
                  ] as Array<[string, keyof Amounts, number, number, any]>).map(([label, key, value, systemValue, Icon]) => <label key={key} className="text-xs font-bold text-slate-600"><span className="flex items-center gap-1.5"><Icon size={14} />{label}</span><input type="number" min="0" step="0.01" value={value} disabled={!manualEntry && key !== 'card'} onChange={e => setAmount(key, e.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2.5 font-mono font-bold disabled:bg-slate-50" /><span className="text-[10px] text-slate-400">System: {money(systemValue)}</span></label>)}
                </div>
                <p className="text-[11px] text-slate-400 mt-3">Card sales are entered separately because order payments currently identify Cash, UPI and other tenders.</p>
              </div>
            </div>
          </div>}

          {step === 1 && <div className="space-y-5">
            <div className="grid xl:grid-cols-[1.2fr_0.8fr] gap-4">
              <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5">
                <h2 className="font-black text-slate-900">Cash Drawer Movements</h2><p className="text-xs text-slate-500 mt-1 mb-4">Record opening cash and every movement during this business day.</p>
                <div className="grid sm:grid-cols-2 gap-3">
                  {([
                    ['Previous Day Balance', 'previousBalance'], ['Total Cash Expense', 'expense'], ['Total Cash Withdrawal', 'withdrawal'],
                    ['Total Cash Top-Up', 'topUp'], ['Total Cash Sales Return', 'salesReturn'], ['Final Card Total', 'card'],
                  ] as Array<[string, keyof Amounts]>).map(([label, key]) => <label key={key} className="text-xs font-bold text-slate-600">{label}
                    <div className="relative mt-1"><span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400">₹</span><input type="number" min="0" step="0.01" value={amounts[key]} onChange={e => setAmount(key, e.target.value)} className="w-full rounded-xl border border-slate-200 pl-7 pr-3 py-3 font-mono font-bold" /></div>
                  </label>)}
                </div>
                <p className="text-[11px] text-slate-400 mt-3">Previous day balance is prefilled with the previous Day-End Expected Cash in Drawer. Adjust it if the cash carried into the drawer differs.</p>
                {((stats.loggedCashExpense || 0) > 0 || (stats.loggedCashWithdrawal || 0) > 0 || (stats.loggedUpiExpense || 0) > 0) && (
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-950">
                    <span>
                      From <b>Daily Expenses</b>: Cash Expense <b>{money(stats.loggedCashExpense || 0)}</b> · Cash Withdrawal <b>{money(stats.loggedCashWithdrawal || 0)}</b> · UPI Out <b>{money((stats.loggedUpiExpense || 0) + (stats.loggedUpiWithdrawal || 0))}</b>
                    </span>
                    <button
                      type="button"
                      onClick={() => setAmounts(prev => ({
                        ...prev,
                        expense: Number(stats.loggedCashExpense || 0),
                        withdrawal: Number(stats.loggedCashWithdrawal || 0),
                      }))}
                      className="px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold text-[11px]"
                    >
                      Sync from Expenses
                    </button>
                  </div>
                )}
              </div>

              <div className="bg-white border border-slate-200 shadow-sm rounded-2xl p-5 flex flex-col justify-between">
                <div><div className="text-xs uppercase tracking-wider text-slate-500 font-bold">Expected Cash in Drawer</div><div className="text-3xl sm:text-4xl font-black font-mono mt-2 text-slate-950">{money(expectedCash)}</div>
                  <div className="mt-5 space-y-2 text-sm text-slate-700"><div className="flex justify-between"><span>Previous day balance</span><b>{money(amounts.previousBalance)}</b></div><div className="flex justify-between"><span>(+) Cash sales</span><b>{money(effectiveCash)}</b></div><div className="flex justify-between"><span>(+) Cash top-up</span><b>{money(amounts.topUp)}</b></div><div className="flex justify-between text-rose-700"><span>(−) Expense / withdrawal / returns</span><b>−{money(amounts.expense + amounts.withdrawal + amounts.salesReturn)}</b></div></div>
                </div>
                <div className={`mt-5 rounded-xl px-3 py-3 font-bold text-sm ${variance === 0 ? 'bg-emerald-50 text-emerald-800' : variance > 0 ? 'bg-blue-50 text-blue-800' : 'bg-rose-50 text-rose-800'}`}>
                  {variance === 0 ? 'Drawer balanced' : variance > 0 ? `Cash overage ${money(variance)}` : `Cash shortage ${money(Math.abs(variance))}`}
                </div>
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 mb-4"><div><h2 className="font-black text-slate-900">Physical Cash Count</h2><p className="text-xs text-slate-500 mt-1">Count notes and coins, or enter the counted total manually.</p></div>
                <div className="flex p-1 rounded-xl bg-slate-100"><button onClick={() => { setCashCountMode('denominations'); setPhysicalCash(0); }} className={`px-3 py-2 rounded-lg text-xs font-bold ${cashCountMode === 'denominations' ? 'bg-white shadow-sm text-slate-900' : 'text-slate-500'}`}>Count denominations</button><button onClick={() => setCashCountMode('manual')} className={`px-3 py-2 rounded-lg text-xs font-bold ${cashCountMode === 'manual' ? 'bg-white shadow-sm text-slate-900' : 'text-slate-500'}`}>Enter total manually</button></div>
              </div>
              {cashCountMode === 'denominations' ? <>
                <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-7 gap-3">
                  {(Object.keys(EMPTY_DENOMINATIONS) as Array<keyof Denominations>).map(key => <label key={key} className="text-xs font-bold text-slate-600">{key === 'coins' ? 'Coins (₹1 each)' : `₹${key} notes`}<input type="number" min="0" step="1" value={denominations[key]} onChange={e => setDenomination(key, e.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-3 font-mono font-bold" /></label>)}
                </div>
                <div className="mt-4 flex items-center justify-between border-t pt-4"><span className="text-sm font-bold text-slate-600">Counted physical cash</span><span className="text-2xl font-black font-mono text-slate-950">{money(denominationTotal)}</span></div>
              </> : <label className="block max-w-sm text-xs font-bold text-slate-600">Final Physical Cash Counted<input type="number" min="0" step="0.01" value={physicalCash} onChange={e => setPhysicalCash(amount(e.target.value))} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-3 text-xl font-mono font-black" /></label>}
              <div className="grid sm:grid-cols-3 gap-3 mt-4"><div className="rounded-xl bg-slate-50 p-3"><div className="text-[10px] uppercase font-bold text-slate-500">Expected Cash</div><div className="text-lg font-black font-mono">{money(expectedCash)}</div></div><div className="rounded-xl bg-slate-50 p-3"><div className="text-[10px] uppercase font-bold text-slate-500">Physical Count</div><div className="text-lg font-black font-mono">{money(countedCash)}</div></div><div className={`rounded-xl p-3 ${variance === 0 ? 'bg-emerald-50 text-emerald-800' : variance > 0 ? 'bg-blue-50 text-blue-800' : 'bg-rose-50 text-rose-800'}`}><div className="text-[10px] uppercase font-bold">Variance</div><div className="text-lg font-black font-mono">{variance > 0 ? '+' : ''}{money(variance)}</div></div></div>
            </div>
          </div>}

          {step === 2 && <div className="space-y-5">
            <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-6">
              <div className="flex items-start justify-between gap-3"><div><h2 className="text-xl font-black text-slate-950">Finalize Day-End Collection</h2><p className="text-sm text-slate-500 mt-1">Review the figures below. Saving creates or updates the final Z-Report for {date}.</p></div><div className={`shrink-0 rounded-xl px-3 py-2 text-xs font-black ${variance === 0 ? 'bg-emerald-100 text-emerald-800' : variance > 0 ? 'bg-blue-100 text-blue-800' : 'bg-rose-100 text-rose-800'}`}>{variance === 0 ? 'BALANCED' : variance > 0 ? 'OVERAGE' : 'SHORTAGE'}</div></div>
              <div className="grid sm:grid-cols-2 xl:grid-cols-4 gap-3 mt-5">
                {[
                  ['Bills', String(effectiveBills)], ['Gross Sales', money(effectiveGross)], ['Cash Sales', money(effectiveCash)], ['UPI', money(effectiveUpi)],
                  ['Card', money(amounts.card)], ['Other Tender', money(effectiveOther)], ['Expected Cash', money(expectedCash)], ['Counted Cash', money(countedCash)],
                  ['Variance', money(variance)], ['GST / Tax', money(effectiveTax)], ['Service Charge', money(effectiveServiceCharge)], ['Net Sales', money(effectiveNet)],
                ].map(([label, value]) => <div key={label} className="rounded-xl border border-slate-200 bg-slate-50 p-3"><div className="text-[10px] uppercase tracking-wider font-bold text-slate-500">{label}</div><div className="text-lg font-black font-mono text-slate-900 mt-1">{value}</div></div>)}
              </div>
              <label className="block text-xs font-bold text-slate-600 mt-5">Shift / collection notes<textarea value={notes} onChange={e => setNotes(e.target.value)} rows={3} placeholder="Add cash handover notes, expenses or any reconciliation details…" className="mt-1 w-full rounded-xl border border-slate-200 p-3 text-sm font-normal" /></label>
              {closedReport && <div className="mt-4 flex gap-2 items-start rounded-xl bg-amber-50 border border-amber-200 p-3 text-xs text-amber-900"><AlertTriangle size={16} className="shrink-0" /><span>This date already has a saved collection. Submitting will update that report with the figures shown.</span></div>}
            </div>
            <div className="bg-white border border-slate-200 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"><div className="text-sm"><b>Ready to close?</b><p className="text-xs text-slate-500 mt-1">Finalizing saves this Z-Report, resets Today&apos;s Dashboard &amp; POS Register to ₹0 for a fresh start, and carries forward Expected Cash ({money(expectedCash)}) as Previous Day Balance.</p></div><button onClick={saveCollection} disabled={saving || loading} className="inline-flex items-center justify-center gap-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-black px-5 py-3 disabled:opacity-50">{saving ? <RefreshCw size={17} className="animate-spin" /> : viewingReportId ? <Save size={17} /> : <Check size={17} />}{saving ? 'Saving report…' : viewingReportId ? 'Update Saved Report' : 'Finalize & End Day (Start Fresh)'}</button></div>
          </div>}

          <div className="flex flex-col sm:flex-row items-center justify-between gap-3 print:hidden">
            <button onClick={() => setStep(current => Math.max(0, current - 1))} disabled={step === 0} className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-bold text-slate-700 disabled:opacity-40"><ArrowLeft size={16} /> Back</button>
            <div className="text-xs text-slate-400">Step {step + 1} of {STEPS.length}</div>
            <div className="w-full sm:w-auto flex flex-col sm:flex-row gap-2">
              <button onClick={saveDraft} disabled={savingDraft || saving || loading || Boolean(closedReport)} title={closedReport ? 'This date is finalized. Use Update Daily Collection to save changes.' : undefined} className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl border border-amber-300 bg-white px-4 py-2.5 text-sm font-bold text-amber-800 disabled:opacity-50"><Save size={16} />{savingDraft ? 'Saving draft…' : 'Save Draft'}</button>
              <button onClick={() => setStep(current => Math.min(STEPS.length - 1, current + 1))} disabled={step === STEPS.length - 1} className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-bold text-white disabled:opacity-40">Next <ArrowRight size={16} /></button>
            </div>
          </div>

          {Array.isArray(data.allReports) && data.allReports.length > 0 && <section className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 print:hidden"><h2 className="font-black text-slate-900 mb-3">Recent Daily Collections</h2><div className="overflow-x-auto"><table className="w-full min-w-[700px] text-sm"><thead className="text-[10px] uppercase tracking-wider text-slate-500 bg-slate-50"><tr><th className="text-left p-2.5">Business Date</th><th className="text-right p-2.5">Bills</th><th className="text-right p-2.5">Gross Sales</th><th className="text-right p-2.5">Expected Cash</th><th className="text-right p-2.5">Cash Count</th><th className="text-right p-2.5">Variance</th><th className="text-center p-2.5">Status</th></tr></thead><tbody>{data.allReports.slice(0, 8).map((report: any) => <tr key={report.id} className="border-t border-slate-100 hover:bg-slate-50 cursor-pointer" onClick={() => { setDate(report.date); setViewingReportId(report.id); }}><td className="p-2.5 font-bold">{report.date}{report.id === viewingReportId && <span className="ml-2 text-[10px] text-amber-700">SELECTED</span>}<div className="text-[10px] text-slate-400 font-normal">{formatDateTime(report.closed_at)}</div></td><td className="p-2.5 text-right">{report.total_bills}</td><td className="p-2.5 text-right font-mono">{money(report.gross_sales)}</td><td className="p-2.5 text-right font-mono">{money(report.expected_cash)}</td><td className="p-2.5 text-right font-mono">{money(report.physical_cash)}</td><td className="p-2.5 text-right font-mono">{money(report.variance)}</td><td className="p-2.5 text-center"><span className={`text-[10px] rounded-full px-2 py-1 font-black ${report.status === 'BALANCED' ? 'bg-emerald-100 text-emerald-800' : report.status === 'OVERAGE' ? 'bg-blue-100 text-blue-800' : 'bg-rose-100 text-rose-800'}`}>{report.status}</span></td></tr>)}</tbody></table></div></section>}
        </> : <div className="bg-white rounded-2xl border p-10 text-center text-slate-500">No collection data found.</div>}
      </div>
      {selectedOrderCategory && <div className="fixed inset-0 z-[60] bg-slate-950/50 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5 print:hidden" onClick={() => setSelectedOrderCategory(null)}>
        <div className="bg-white w-full max-w-4xl max-h-[88vh] rounded-2xl shadow-2xl overflow-hidden flex flex-col" onClick={e => e.stopPropagation()}>
          <div className="flex items-center justify-between px-5 py-4 border-b"><div><h2 className="font-black text-slate-900">{ORDER_CATEGORIES.find(([key]) => key === selectedOrderCategory)?.[1] || 'Order Details'}</h2><p className="text-xs text-slate-500 mt-1">{(data?.liveStats?.orderDetails?.[selectedOrderCategory] || []).length} records · {date}</p></div><button onClick={() => setSelectedOrderCategory(null)} className="p-2 rounded-lg hover:bg-slate-100"><X size={18} /></button></div>
          <div className="overflow-auto"><table className="w-full min-w-[700px] text-sm"><thead className="sticky top-0 bg-slate-50 text-[10px] uppercase tracking-wider text-slate-500"><tr><th className="text-left p-3">Order / Invoice</th><th className="text-left p-3">Table / Channel</th><th className="text-left p-3">Time</th><th className="text-left p-3">Payment</th><th className="text-left p-3">Status</th><th className="text-right p-3">Amount</th></tr></thead><tbody>
            {(data?.liveStats?.orderDetails?.[selectedOrderCategory] || []).map((row: any) => <tr key={`${selectedOrderCategory}-${row.id}`} className="border-t border-slate-100"><td className="p-3 font-mono font-bold">{row.order_number}</td><td className="p-3">{row.table_number ? (String(row.table_number).match(/^(Swiggy|Zomato|Takeaway)/i) ? row.table_number : formatPosTableLabel(String(row.table_number), getSectionNameForTable(String(row.table_number), sections))) : '—'}</td><td className="p-3">{formatDateTime(row.created_at)}</td><td className="p-3">{row.payment_method || '—'}</td><td className="p-3 capitalize">{String(row.status || '').replace('_', ' ')}</td><td className="p-3 text-right font-mono font-bold">{money(row.total_amount)}</td></tr>)}
            {(data?.liveStats?.orderDetails?.[selectedOrderCategory] || []).length === 0 && <tr><td colSpan={6} className="p-10 text-center text-slate-400">No records for this category on this business date.</td></tr>}
          </tbody></table></div>
        </div>
      </div>}
      <style jsx global>{`@media print { aside, nav, button, input[type="date"] { display: none !important; } body { background: white !important; } }`}</style>
    </div>
  );
}
