"use client";
import { useState } from "react";

function todayLocalStr() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export default function BackupPage() {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  // Date-wise delete state
  const [startDate, setStartDate] = useState(todayLocalStr);
  const [endDate, setEndDate] = useState(todayLocalStr);
  const [confirmText, setConfirmText] = useState("");
  const [delBusy, setDelBusy] = useState(false);
  const [delMsg, setDelMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const download = async () => {
    setBusy(true); setMsg("");
    try {
      const r = await fetch("/api/admin/backup", { cache: "no-store" });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).message || "Failed");
      const blob = await r.blob();
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `hotel-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(a.href);
      setMsg("Backup downloaded. Keep it somewhere safe (Google Drive / pen drive).");
    } catch (e: any) { setMsg(e.message || "Failed"); }
    setBusy(false);
  };

  const handleDeleteByDate = async (e: React.FormEvent) => {
    e.preventDefault();
    setDelMsg(null);
    if (!startDate || !endDate || startDate > endDate) {
      setDelMsg({ ok: false, text: "Please select a valid From and To date." });
      return;
    }
    if (confirmText.trim() !== "DELETE") {
      setDelMsg({ ok: false, text: 'Type DELETE in the confirmation box to proceed.' });
      return;
    }

    setDelBusy(true);
    try {
      const r = await fetch("/api/admin/delete-by-date", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          startDate,
          endDate,
          confirm: "DELETE_BY_DATE",
        }),
      });
      const data = await r.json();
      if (!r.ok || !data.success) {
        throw new Error(data.error || "Failed to delete past data");
      }
      setConfirmText("");
      setDelMsg({
        ok: true,
        text: `Deleted ${data.deletedOrders} settled order(s), ${data.removedExpenses} expense(s), and ${data.removedReports} day-close report(s) for ${data.startDate} to ${data.endDate}.`,
      });
    } catch (err: any) {
      setDelMsg({ ok: false, text: err.message || "Failed to delete data" });
    } finally {
      setDelBusy(false);
    }
  };

  return (
    <div className="p-4 md:p-8 max-w-2xl mx-auto space-y-8">
      <div className="space-y-4">
        <h1 className="text-2xl font-bold">Data Backup</h1>
        <p className="text-sm text-gray-600">
          Every night at 2:00 AM the system saves a full copy (orders, menu, inventory, invoice numbers, audit log) to a private Supabase Storage bucket
          called <b>backups</b> and keeps the last 30 days. You can also download a copy yourself any time.
        </p>
        <button onClick={download} disabled={busy} className="rounded-xl bg-emerald-600 px-5 py-3 font-bold text-white disabled:opacity-50">
          {busy ? "Preparing…" : "⬇ Download full backup now"}
        </button>
        {msg && <p className="text-sm text-gray-700">{msg}</p>}
      </div>

      <div className="border-t pt-6 space-y-4">
        <div>
          <h2 className="text-lg font-bold text-red-700">Delete Past Data by Date (Owner Only)</h2>
          <p className="text-xs text-gray-600 mt-1">
            Deletes settled orders, expenses, and day-close reports only for the selected date range. Active running table orders and other dates are never touched, and no entry is recorded in Audit Logs.
          </p>
        </div>

        <form onSubmit={handleDeleteByDate} className="rounded-2xl border border-red-200 bg-red-50/40 p-4 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block text-xs font-bold text-gray-700">
              From Date
              <input
                type="date"
                value={startDate}
                onChange={(e) => {
                  setStartDate(e.target.value);
                  if (e.target.value > endDate) setEndDate(e.target.value);
                }}
                className="mt-1 w-full rounded-xl border border-gray-300 bg-white px-3 py-2 text-sm font-medium"
                required
              />
            </label>
            <label className="block text-xs font-bold text-gray-700">
              To Date
              <input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                min={startDate}
                className="mt-1 w-full rounded-xl border border-gray-300 bg-white px-3 py-2 text-sm font-medium"
                required
              />
            </label>
          </div>

          <label className="block text-xs font-bold text-gray-700">
            Type <span className="font-mono text-red-700">DELETE</span> to confirm
            <input
              type="text"
              placeholder="DELETE"
              value={confirmText}
              onChange={(e) => setConfirmText(e.target.value)}
              className="mt-1 w-full rounded-xl border border-gray-300 bg-white px-3 py-2 text-sm font-mono"
            />
          </label>

          <button
            type="submit"
            disabled={delBusy}
            className="rounded-xl bg-red-600 hover:bg-red-700 px-5 py-2.5 text-sm font-bold text-white disabled:opacity-50"
          >
            {delBusy ? "Deleting…" : "Delete Selected Date Data"}
          </button>

          {delMsg && (
            <p className={`text-xs font-bold ${delMsg.ok ? "text-emerald-700" : "text-red-700"}`}>
              {delMsg.text}
            </p>
          )}
        </form>
      </div>
    </div>
  );
}
