"use client";

import React, { useEffect, useState } from "react";
import toast from "react-hot-toast";
import { BillingSettings, DEFAULT_BILLING, acAmount } from "@/lib/billing";

export default function BillingSettingsPage() {
  const [s, setS] = useState<BillingSettings>(DEFAULT_BILLING);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    fetch("/api/billing-settings", { cache: "no-store" }).then(r => r.json())
      .then(j => { if (j?.settings) setS(j.settings); })
      .finally(() => setLoading(false));
  }, []);

  const save = async () => {
    setSaving(true);
    try {
      const res = await fetch("/api/billing-settings", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(s),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message || "Could not save");
      setS(json.settings);
      toast.success("Billing settings saved");
    } catch (e: any) { toast.error(e?.message || "Could not save"); }
    setSaving(false);
  };

  if (loading) return <div className="p-8 text-gray-500">Loading…</div>;
  const sample = acAmount(1000, { ...s, acEnabled: true });
  const hh = (h: number) => `${h === 0 ? 12 : h > 12 ? h - 12 : h}:00 ${h < 12 ? "AM" : "PM"}`;

  return (
    <div className="min-h-screen bg-gray-50 p-3 sm:p-6 lg:p-10 w-full max-w-full overflow-x-hidden">
      <div className="max-w-2xl mx-auto space-y-6">
        <h1 className="text-2xl font-bold text-gray-900">Billing Settings</h1>

        <section className="bg-white rounded-2xl border p-5 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="font-bold text-gray-900">AC Hall Charge</h2>
              <p className="text-sm text-gray-500">Added to every bill (GST applies on it). Cashier / POS can waive it on a single bill.</p>
            </div>
            <label className="flex items-center gap-2 text-sm font-semibold shrink-0">
              <input type="checkbox" className="w-5 h-5 accent-amber-600" checked={s.acEnabled}
                onChange={e => setS({ ...s, acEnabled: e.target.checked })} /> On
            </label>
          </div>
          <div className={`grid grid-cols-1 sm:grid-cols-3 gap-3 ${s.acEnabled ? "" : "opacity-50 pointer-events-none"}`}>
            <label className="text-xs font-semibold text-gray-600">Type
              <select className="mt-1 w-full border rounded-lg p-2 text-sm" value={s.acMode}
                onChange={e => setS({ ...s, acMode: e.target.value as "percent" | "flat" })}>
                <option value="percent">Percent of food bill (%)</option>
                <option value="flat">Fixed amount per bill (₹)</option>
              </select>
            </label>
            <label className="text-xs font-semibold text-gray-600">{s.acMode === "percent" ? "Percent (%)" : "Amount (₹)"}
              <input type="number" min={0} className="mt-1 w-full border rounded-lg p-2 text-sm" value={s.acValue || ""}
                onChange={e => setS({ ...s, acValue: Number(e.target.value) })} />
            </label>
            <label className="text-xs font-semibold text-gray-600">Name on bill
              <input className="mt-1 w-full border rounded-lg p-2 text-sm" value={s.acLabel} maxLength={30}
                onChange={e => setS({ ...s, acLabel: e.target.value })} />
            </label>
          </div>
          {s.acEnabled && s.acValue > 0 && (
            <p className="text-sm text-amber-800 bg-amber-50 rounded-lg p-3">
              Example: on a ₹1000 food bill the {s.acLabel} will be <b>₹{sample}</b>.
            </p>
          )}
        </section>

        <section className="bg-white rounded-2xl border p-5 space-y-3">
          <h2 className="font-bold text-gray-900">Business day starts at</h2>
          <p className="text-sm text-gray-500">
            Your day does not end at 12 AM. Sales, Z-report / day close and “Today” totals run from this hour to the same hour next day,
            so late-night bills (up to 3-4 AM) count in the day they belong to.
          </p>
          <select className="border rounded-lg p-2 text-sm" value={s.dayStartHour}
            onChange={e => setS({ ...s, dayStartHour: Number(e.target.value) })}>
            {[0, 1, 2, 3, 4, 5, 6, 7, 8].map(h => <option key={h} value={h}>{hh(h)}</option>)}
          </select>
          <p className="text-xs text-gray-500">Pick a time after the last customer leaves. Default is 4:00 AM.</p>
        </section>

        <button onClick={save} disabled={saving}
          className="w-full sm:w-auto px-8 py-3 rounded-xl bg-gray-900 text-white font-bold disabled:opacity-50">
          {saving ? "Saving…" : "Save"}
        </button>
      </div>
    </div>
  );
}
