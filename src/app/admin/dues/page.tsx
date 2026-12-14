"use client";

import React, { useEffect, useState } from "react";
import toast from "react-hot-toast";
import { Check, X } from "lucide-react";

type DuePaymentEvent = { amount: number; method: string; created_at: string };

type DuePayment = {
  id: string;
  name: string;
  phone: string;
  amount: number;
  total_amount?: number;
  paid_amount?: number;
  table: string;
  created_at: string;
  order_ids: number[];
  paid_on?: string | null;
  payments?: DuePaymentEvent[];
};

export default function DuePaymentsPage() {
  const [dues, setDues] = useState<DuePayment[]>([]);
  const [cleared, setCleared] = useState<DuePayment[]>([]);
  const [selectedDue, setSelectedDue] = useState<DuePayment | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<"CASH" | "UPI">("CASH");
  const [settling, setSettling] = useState(false);
  const [loading, setLoading] = useState(true);

  const load = async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/admin/due-payments", { cache: "no-store" });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || "Could not load dues");
      setDues(data.dues || []);
      setCleared(data.cleared || []);
    } catch (error: any) {
      toast.error(error.message || "Could not load dues");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const markPaid = async () => {
    if (!selectedDue) return;
    setSettling(true);
    try {
      const res = await fetch("/api/admin/due-payments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "mark-paid", order_ids: selectedDue.order_ids, payment_method: paymentMethod }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || "Could not mark paid");
      toast.success(`Due paid via ${paymentMethod}`);
      setSelectedDue(null);
      await load();
    } catch (error: any) {
      toast.error(error.message || "Could not mark paid");
    } finally {
      setSettling(false);
    }
  };

  const dateTime = (value?: string | null) => value ? new Date(value).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "—";

  return (
    <div className="p-4 sm:p-6 space-y-5">
      <div>
        <h1 className="text-2xl font-black text-gray-900">Due Payments</h1>
        <p className="text-sm text-gray-500">Customer dues recorded from POS.</p>
      </div>

      <div className="bg-white border border-gray-200 rounded-2xl overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-gray-500">Loading dues...</div>
        ) : dues.length === 0 ? (
          <div className="p-8 text-center text-gray-500">No outstanding due payments.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-gray-50 text-xs uppercase text-gray-500">
                <tr>
                  <th className="p-3">Customer</th>
                  <th className="p-3">Phone</th>
                  <th className="p-3">Table</th>
                  <th className="p-3">Bill Total</th>
                  <th className="p-3">Paid</th>
                  <th className="p-3">Balance Due</th>
                  <th className="p-3">Date</th>
                  <th className="p-3">Action</th>
                </tr>
              </thead>
              <tbody>
                {dues.map(due => (
                  <tr key={due.id} className="border-t border-gray-100">
                    <td className="p-3 font-bold text-gray-900">{due.name}</td>
                    <td className="p-3 font-mono">{due.phone}</td>
                    <td className="p-3">{due.table}</td>
                    <td className="p-3">₹{due.total_amount ?? due.amount}</td>
                    <td className="p-3 text-emerald-700">₹{due.paid_amount ?? 0}</td>
                    <td className="p-3 font-mono font-bold">₹{due.amount}</td>
                    <td className="p-3">{dateTime(due.created_at)}{(due.payments || []).length > 0 && <div className="mt-1 text-xs text-gray-500">Received: {(due.payments || []).map(payment => `${payment.method} ₹${payment.amount}`).join(" · ")}</div>}</td>
                    <td className="p-3">
                      <button
                        onClick={() => { setSelectedDue(due); setPaymentMethod("CASH"); }}
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold"
                      >
                        Mark Paid
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <section className="bg-white border border-gray-200 rounded-2xl overflow-hidden">
        <div className="p-4 border-b border-gray-100"><h2 className="font-black text-gray-900">Cleared Payments</h2><p className="text-xs text-gray-500 mt-1">Settled dues are included in Sales Report and grouped by their bill settlement date.</p></div>
        {loading ? <div className="p-6 text-center text-gray-500">Loading cleared payments…</div> : cleared.length === 0 ? <div className="p-6 text-center text-gray-500">No cleared due payments yet.</div> : <div className="overflow-x-auto"><table className="w-full text-left text-sm min-w-[760px]"><thead className="bg-gray-50 text-xs uppercase text-gray-500"><tr><th className="p-3">Customer</th><th className="p-3">Table</th><th className="p-3">Bill Total</th><th className="p-3">Payment History</th><th className="p-3">Cleared On</th></tr></thead><tbody>{cleared.map(due => <tr key={due.id} className="border-t border-gray-100"><td className="p-3"><div className="font-bold text-gray-900">{due.name || "Customer"}</div><div className="text-xs text-gray-500">{due.phone}</div></td><td className="p-3">{due.table}</td><td className="p-3 font-bold">₹{due.total_amount ?? due.paid_amount ?? 0}</td><td className="p-3">{(due.payments || []).map((payment, index) => <div key={`${payment.created_at}-${index}`} className="whitespace-nowrap">₹{payment.amount} · {payment.method} · {dateTime(payment.created_at)}</div>)}</td><td className="p-3">{dateTime(due.paid_on)}</td></tr>)}</tbody></table></div>}
      </section>

      {selectedDue && <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4" onClick={() => !settling && setSelectedDue(null)}>
        <div className="bg-white w-full max-w-md rounded-2xl shadow-2xl p-5" onClick={event => event.stopPropagation()}>
          <div className="flex items-start justify-between gap-3"><div><h2 className="text-lg font-black text-gray-900">Record Due Payment</h2><p className="text-sm text-gray-500 mt-1">{selectedDue.name} · Table {selectedDue.table}</p></div><button onClick={() => setSelectedDue(null)} disabled={settling} className="p-2 rounded-lg hover:bg-gray-100"><X size={18} /></button></div>
          <div className="mt-5 rounded-xl bg-emerald-50 p-4"><div className="text-xs font-bold uppercase text-emerald-700">Balance being cleared</div><div className="text-2xl font-black text-emerald-900 mt-1">₹{selectedDue.amount}</div></div>
          <label className="block mt-4 text-sm font-bold text-gray-700">Paid via<select value={paymentMethod} onChange={event => setPaymentMethod(event.target.value as "CASH" | "UPI")} className="mt-1 w-full rounded-xl border border-gray-300 bg-white px-3 py-3"><option value="CASH">Cash</option><option value="UPI">UPI</option></select></label>
          <div className="mt-3 text-xs text-gray-500">Payment date and time will be recorded automatically: <b>{dateTime(new Date().toISOString())}</b></div>
          <div className="mt-5 flex justify-end gap-2"><button onClick={() => setSelectedDue(null)} disabled={settling} className="px-4 py-2 rounded-xl border border-gray-300 font-bold text-gray-700">Cancel</button><button onClick={markPaid} disabled={settling} className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-600 text-white font-bold disabled:opacity-50"><Check size={16} />{settling ? "Saving…" : "Confirm Paid"}</button></div>
        </div>
      </div>}
    </div>
  );
}
