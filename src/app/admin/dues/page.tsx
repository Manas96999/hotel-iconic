"use client";

import React, { useEffect, useState } from "react";
import toast from "react-hot-toast";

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
};

export default function DuePaymentsPage() {
  const [dues, setDues] = useState<DuePayment[]>([]);
  const [loading, setLoading] = useState(true);

  const load = async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/admin/due-payments", { cache: "no-store" });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || "Could not load dues");
      setDues(data.dues || []);
    } catch (error: any) {
      toast.error(error.message || "Could not load dues");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const markPaid = async (due: DuePayment) => {
    try {
      const res = await fetch("/api/admin/due-payments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "mark-paid", order_ids: due.order_ids }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || "Could not mark paid");
      toast.success("Due marked paid");
      load();
    } catch (error: any) {
      toast.error(error.message || "Could not mark paid");
    }
  };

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
          <div className="p-8 text-center text-gray-500">No due payments recorded.</div>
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
                    <td className="p-3">{new Date(due.created_at).toLocaleString("en-IN")}</td>
                    <td className="p-3">
                      <button
                        onClick={() => markPaid(due)}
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
    </div>
  );
}
