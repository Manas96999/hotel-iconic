"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  Banknote,
  CalendarDays,
  Plus,
  RefreshCw,
  Smartphone,
  Trash2,
  Wallet,
  ArrowDownRight,
} from "lucide-react";
import toast from "react-hot-toast";
import { useBilling } from "@/lib/useBilling";
import { businessDate } from "@/lib/businessDay";

interface ExpenseEntry {
  id: string;
  date: string;
  title: string;
  category: string;
  type: "EXPENSE" | "WITHDRAWAL";
  mode: "CASH" | "UPI";
  amount: number;
  notes?: string;
  created_at: string;
}

const CATEGORIES = [
  "Vegetable / Grocery",
  "Worker / Staff",
  "Milk / Dairy",
  "Gas / Fuel",
  "Ice / Water / Tea",
  "Cash Withdrawal",
  "Maintenance / Repair",
  "Other",
];

const QUICK_PRESETS = [
  { label: "Vegetables / Sabzi", category: "Vegetable / Grocery", type: "EXPENSE" as const },
  { label: "Worker Cash Advance", category: "Worker / Staff", type: "EXPENSE" as const },
  { label: "Milk / Paneer / Curd", category: "Milk / Dairy", type: "EXPENSE" as const },
  { label: "Tea / Ice / Water", category: "Ice / Water / Tea", type: "EXPENSE" as const },
  { label: "Cash Withdrawal", category: "Cash Withdrawal", type: "WITHDRAWAL" as const },
];

const money = (value: number) =>
  `₹${(Number(value) || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

export default function DailyExpensesPage() {
  const dayStartHour = useBilling().dayStartHour;
  const [date, setDate] = useState("");
  const [showAllDates, setShowAllDates] = useState(false);
  const [filterTab, setFilterTab] = useState<"ALL" | "CASH" | "UPI" | "WITHDRAWAL">("ALL");
  const [entries, setEntries] = useState<ExpenseEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  // New entry form
  const [entryType, setEntryType] = useState<"EXPENSE" | "WITHDRAWAL">("EXPENSE");
  const [mode, setMode] = useState<"CASH" | "UPI">("CASH");
  const [title, setTitle] = useState("");
  const [category, setCategory] = useState("Vegetable / Grocery");
  const [amount, setAmount] = useState("");
  const [notes, setNotes] = useState("");

  useEffect(() => {
    if (!date) setDate(businessDate(new Date(), dayStartHour));
  }, [date, dayStartHour]);

  const loadExpenses = async (selectedDate: string, all = showAllDates) => {
    if (!selectedDate) return;
    setLoading(true);
    try {
      const res = await fetch(
        `/api/admin/expenses?date=${encodeURIComponent(selectedDate)}${all ? "&all=true" : ""}`,
        { cache: "no-store" },
      );
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message || "Failed to load expenses");
      setEntries(Array.isArray(json.entries) ? json.entries : []);
    } catch (err: any) {
      toast.error(err?.message || "Could not load expenses");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (date) void loadExpenses(date, showAllDates);
  }, [date, showAllDates]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const numericAmt = Number(amount);
    if (!title.trim()) return toast.error("Enter expense or withdrawal description");
    if (!Number.isFinite(numericAmt) || numericAmt <= 0) {
      return toast.error("Enter a valid positive amount");
    }

    setSaving(true);
    try {
      const res = await fetch("/api/admin/expenses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          date,
          title: title.trim(),
          category,
          type: entryType,
          mode,
          amount: numericAmt,
          notes: notes.trim(),
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message || "Failed to save entry");
      toast.success("Entry saved!");
      setTitle("");
      setAmount("");
      setNotes("");
      await loadExpenses(date, showAllDates);
    } catch (err: any) {
      toast.error(err?.message || "Failed to save entry");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!confirm("Delete this expense/withdrawal entry?")) return;
    try {
      const res = await fetch(`/api/admin/expenses?id=${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message || "Delete failed");
      toast.success("Entry removed");
      await loadExpenses(date, showAllDates);
    } catch (err: any) {
      toast.error(err?.message || "Could not delete entry");
    }
  };

  const totals = useMemo(() => {
    let cashExpense = 0;
    let cashWithdrawal = 0;
    let upiOut = 0;
    for (const item of entries) {
      const amt = Number(item.amount) || 0;
      if (item.mode === "UPI") {
        upiOut += amt;
      } else if (item.type === "WITHDRAWAL") {
        cashWithdrawal += amt;
      } else {
        cashExpense += amt;
      }
    }
    return {
      cashExpense,
      cashWithdrawal,
      totalCashOut: cashExpense + cashWithdrawal,
      upiOut,
      grandTotal: cashExpense + cashWithdrawal + upiOut,
    };
  }, [entries]);

  const visibleEntries = useMemo(() => {
    return entries.filter((item) => {
      if (filterTab === "CASH") return item.mode === "CASH";
      if (filterTab === "UPI") return item.mode === "UPI";
      if (filterTab === "WITHDRAWAL") return item.type === "WITHDRAWAL";
      return true;
    });
  }, [entries, filterTab]);

  return (
    <div className="space-y-5 max-w-6xl mx-auto pb-12">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 bg-white border border-[#e6dfd5] rounded-2xl p-4 sm:p-5 shadow-xs">
        <div>
          <h1 className="text-xl sm:text-2xl font-black text-[#1E1B16] flex items-center gap-2">
            <Wallet className="text-amber-600" size={24} />
            Daily Expenses & Cash Withdrawals
          </h1>
          <p className="text-xs text-[#6F624E] mt-1">
            Track daily vegetable, staff, store expenses (Cash / UPI) and cash drawer withdrawals. Cash totals sync automatically to Daily Collection.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 bg-[#FAF7F2] border border-[#e6dfd5] rounded-xl px-3 py-2">
            <CalendarDays size={15} className="text-[#6F624E]" />
            <input
              type="date"
              value={date}
              onChange={(e) => {
                setShowAllDates(false);
                setDate(e.target.value);
              }}
              className="bg-transparent text-xs font-bold text-[#1E1B16] outline-none"
            />
          </div>
          <button
            type="button"
            onClick={() => setShowAllDates((v) => !v)}
            className={`px-3 py-2 rounded-xl text-xs font-bold border transition ${
              showAllDates
                ? "bg-[#1E1B16] text-white border-[#1E1B16]"
                : "bg-white text-[#1E1B16] border-[#e6dfd5] hover:bg-[#FAF7F2]"
            }`}
          >
            {showAllDates ? "All Dates" : "Selected Date"}
          </button>
          <button
            type="button"
            onClick={() => date && loadExpenses(date, showAllDates)}
            className="p-2 rounded-xl border border-[#e6dfd5] bg-white hover:bg-[#FAF7F2] text-[#1E1B16]"
            title="Refresh"
          >
            <RefreshCw size={15} className={loading ? "animate-spin" : ""} />
          </button>
        </div>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white border border-[#e6dfd5] rounded-2xl p-4 shadow-xs">
          <div className="text-[11px] font-bold uppercase tracking-wider text-gray-500">Cash Expenses</div>
          <div className="text-2xl font-black font-mono text-rose-700 mt-1">{money(totals.cashExpense)}</div>
          <div className="text-[11px] text-gray-500 mt-0.5">Vegetables, staff, petty cash</div>
        </div>
        <div className="bg-white border border-[#e6dfd5] rounded-2xl p-4 shadow-xs">
          <div className="text-[11px] font-bold uppercase tracking-wider text-gray-500">Cash Withdrawals</div>
          <div className="text-2xl font-black font-mono text-amber-700 mt-1">{money(totals.cashWithdrawal)}</div>
          <div className="text-[11px] text-gray-500 mt-0.5">Counter cash drawn out</div>
        </div>
        <div className="bg-white border border-[#e6dfd5] rounded-2xl p-4 shadow-xs">
          <div className="text-[11px] font-bold uppercase tracking-wider text-gray-500">Total Cash Out (Drawer)</div>
          <div className="text-2xl font-black font-mono text-[#1E1B16] mt-1">{money(totals.totalCashOut)}</div>
          <div className="text-[11px] text-gray-500 mt-0.5">Deducted in Daily Collection</div>
        </div>
        <div className="bg-white border border-[#e6dfd5] rounded-2xl p-4 shadow-xs">
          <div className="text-[11px] font-bold uppercase tracking-wider text-gray-500">UPI Paid Out</div>
          <div className="text-2xl font-black font-mono text-purple-700 mt-1">{money(totals.upiOut)}</div>
          <div className="text-[11px] text-gray-500 mt-0.5">Total Out: {money(totals.grandTotal)}</div>
        </div>
      </div>

      <div className="grid lg:grid-cols-[380px_1fr] gap-5 items-start">
        {/* Add Expense / Cash Withdrawal Form */}
        <form onSubmit={handleAdd} className="bg-white border border-[#e6dfd5] rounded-2xl p-5 shadow-xs space-y-4">
          <h2 className="font-black text-base text-[#1E1B16] flex items-center gap-2">
            <ArrowDownRight className="text-amber-600" size={18} />
            Add Expense / Withdrawal
          </h2>

          {/* Type & Payment Mode */}
          <div className="grid grid-cols-2 gap-2">
            <div>
              <span className="block text-[11px] font-bold text-gray-600 mb-1">Entry Type</span>
              <div className="grid grid-cols-2 gap-1 p-1 bg-[#FAF7F2] rounded-xl border border-[#e6dfd5]">
                <button
                  type="button"
                  onClick={() => setEntryType("EXPENSE")}
                  className={`py-1.5 rounded-lg text-xs font-bold transition ${
                    entryType === "EXPENSE" ? "bg-[#1E1B16] text-white" : "text-gray-600"
                  }`}
                >
                  Expense
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEntryType("WITHDRAWAL");
                    setCategory("Cash Withdrawal");
                    if (!title.trim()) setTitle("Cash Withdrawal");
                  }}
                  className={`py-1.5 rounded-lg text-xs font-bold transition ${
                    entryType === "WITHDRAWAL" ? "bg-amber-600 text-white" : "text-gray-600"
                  }`}
                >
                  Withdraw
                </button>
              </div>
            </div>

            <div>
              <span className="block text-[11px] font-bold text-gray-600 mb-1">Payment Mode</span>
              <div className="grid grid-cols-2 gap-1 p-1 bg-[#FAF7F2] rounded-xl border border-[#e6dfd5]">
                <button
                  type="button"
                  onClick={() => setMode("CASH")}
                  className={`py-1.5 rounded-lg text-xs font-bold flex items-center justify-center gap-1 transition ${
                    mode === "CASH" ? "bg-emerald-600 text-white" : "text-gray-600"
                  }`}
                >
                  <Banknote size={13} /> Cash
                </button>
                <button
                  type="button"
                  onClick={() => setMode("UPI")}
                  className={`py-1.5 rounded-lg text-xs font-bold flex items-center justify-center gap-1 transition ${
                    mode === "UPI" ? "bg-purple-600 text-white" : "text-gray-600"
                  }`}
                >
                  <Smartphone size={13} /> UPI
                </button>
              </div>
            </div>
          </div>

          {/* Quick Presets */}
          <div>
            <span className="block text-[11px] font-bold text-gray-600 mb-1.5">Quick Fill</span>
            <div className="flex flex-wrap gap-1.5">
              {QUICK_PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => {
                    setTitle(p.label);
                    setCategory(p.category);
                    setEntryType(p.type);
                  }}
                  className="px-2.5 py-1 rounded-lg bg-[#FAF7F2] hover:bg-[#efe8dc] border border-[#e6dfd5] text-[11px] font-bold text-[#1E1B16]"
                >
                  + {p.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-gray-700 mb-1">Paid For / Reason *</label>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Vegetables, Worker Rahul Advance, Milk..."
              className="w-full rounded-xl border border-gray-200 px-3 py-2.5 text-sm font-medium outline-none focus:border-amber-500"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-gray-700 mb-1">Category</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full rounded-xl border border-gray-200 px-3 py-2.5 text-xs font-bold outline-none focus:border-amber-500 bg-white"
              >
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-bold text-gray-700 mb-1">Amount (₹) *</label>
              <input
                type="number"
                required
                min="1"
                step="0.01"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="0"
                className="w-full rounded-xl border border-gray-200 px-3 py-2.5 text-sm font-mono font-black outline-none focus:border-amber-500"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-gray-700 mb-1">Notes (Optional)</label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Vendor name, bill ref, or staff note..."
              className="w-full rounded-xl border border-gray-200 px-3 py-2 text-xs outline-none focus:border-amber-500"
            />
          </div>

          <button
            type="submit"
            disabled={saving}
            className="w-full py-3 rounded-xl bg-[#1E1B16] hover:bg-black text-white font-black text-sm flex items-center justify-center gap-2 shadow-md disabled:opacity-50"
          >
            <Plus size={16} />
            {saving ? "Saving..." : "Record Entry"}
          </button>
        </form>

        {/* Entries List */}
        <div className="bg-white border border-[#e6dfd5] rounded-2xl p-4 sm:p-5 shadow-xs space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 pb-3">
            <div>
              <h2 className="font-black text-base text-[#1E1B16]">
                {showAllDates ? "All Expense Entries" : `Entries for ${date}`}
              </h2>
              <p className="text-xs text-gray-500">{visibleEntries.length} records</p>
            </div>

            <div className="flex items-center gap-1 p-1 bg-[#FAF7F2] rounded-xl border border-[#e6dfd5] text-xs font-bold">
              {(["ALL", "CASH", "UPI", "WITHDRAWAL"] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setFilterTab(tab)}
                  className={`px-2.5 py-1 rounded-lg transition ${
                    filterTab === tab ? "bg-[#1E1B16] text-white" : "text-gray-600 hover:text-gray-900"
                  }`}
                >
                  {tab === "ALL" ? "All" : tab === "CASH" ? "Cash" : tab === "UPI" ? "UPI" : "Withdrawals"}
                </button>
              ))}
            </div>
          </div>

          {visibleEntries.length === 0 ? (
            <div className="py-12 text-center text-sm text-gray-400">
              No expense or withdrawal entries recorded {showAllDates ? "yet" : `for ${date}`}.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm min-w-[540px]">
                <thead className="bg-[#FAF7F2] text-[10px] uppercase tracking-wider text-gray-500">
                  <tr>
                    <th className="text-left p-2.5 rounded-l-lg">Description</th>
                    <th className="text-left p-2.5">Category</th>
                    <th className="text-left p-2.5">Type</th>
                    <th className="text-left p-2.5">Mode</th>
                    <th className="text-right p-2.5">Amount</th>
                    <th className="text-right p-2.5 rounded-r-lg">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {visibleEntries.map((item) => (
                    <tr key={item.id} className="hover:bg-gray-50/70">
                      <td className="p-2.5">
                        <div className="font-bold text-[#1E1B16]">{item.title}</div>
                        <div className="text-[11px] text-gray-400">
                          {item.date} · {new Date(item.created_at).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}
                          {item.notes ? ` · ${item.notes}` : ""}
                        </div>
                      </td>
                      <td className="p-2.5 text-xs text-gray-600">{item.category}</td>
                      <td className="p-2.5">
                        <span
                          className={`text-[10px] font-black px-2 py-0.5 rounded-full ${
                            item.type === "WITHDRAWAL"
                              ? "bg-amber-100 text-amber-800"
                              : "bg-slate-100 text-slate-700"
                          }`}
                        >
                          {item.type === "WITHDRAWAL" ? "WITHDRAWAL" : "EXPENSE"}
                        </span>
                      </td>
                      <td className="p-2.5">
                        <span
                          className={`text-[10px] font-black px-2 py-0.5 rounded-full ${
                            item.mode === "UPI"
                              ? "bg-purple-100 text-purple-800"
                              : "bg-emerald-100 text-emerald-800"
                          }`}
                        >
                          {item.mode}
                        </span>
                      </td>
                      <td className="p-2.5 text-right font-mono font-black text-[#1E1B16]">
                        {money(item.amount)}
                      </td>
                      <td className="p-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => handleDelete(item.id)}
                          className="p-1.5 text-rose-500 hover:text-rose-700 hover:bg-rose-50 rounded-lg"
                          title="Delete entry"
                        >
                          <Trash2 size={15} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
