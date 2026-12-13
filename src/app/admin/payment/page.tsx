"use client";

import React, { useEffect, useState } from "react";
import toast from "react-hot-toast";
import { DEFAULT_PAYMENT, PaymentSettings, payQrImage, isStaticQr } from "@/lib/payment";

export default function PaymentSettingsPage() {
  const [s, setS] = useState<PaymentSettings>(DEFAULT_PAYMENT);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);

  useEffect(() => {
    fetch("/api/payment-settings", { cache: "no-store" })
      .then(r => r.json())
      .then(j => { if (j?.settings) setS(j.settings); })
      .finally(() => setLoading(false));
  }, []);

  const upload = async (file: File) => {
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/admin/upload-image", { method: "POST", body: fd });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message || "Upload failed");
      setS(prev => ({ ...prev, staticQrUrl: json.publicUrl, mode: "static" }));
      toast.success("QR image uploaded — press Save to apply");
    } catch (e: any) {
      toast.error(e?.message || "Upload failed");
    }
    setUploading(false);
  };

  const save = async () => {
    setSaving(true);
    try {
      const res = await fetch("/api/payment-settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(s),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message || "Could not save");
      setS(json.settings);
      toast.success("Payment QR updated. All bills now use it.");
    } catch (e: any) {
      toast.error(e?.message || "Could not save");
    }
    setSaving(false);
  };

  if (loading) return <div className="p-8 text-gray-500">Loading…</div>;

  const preview = payQrImage(s, 500, "Preview", 220);

  return (
    <div className="min-h-screen bg-gray-50 p-3 sm:p-6 lg:p-10 w-full max-w-full overflow-x-hidden">
      <div className="max-w-3xl mx-auto">
        <h1 className="text-2xl sm:text-3xl font-black text-gray-900">💳 Payment QR</h1>
        <p className="text-gray-500 text-sm mt-1 mb-6">
          Yahan se set karo ki customer ke bill par kaunsa QR dikhe aur paise kis account me aayein.
        </p>

        <div className="grid md:grid-cols-2 gap-5">
          <div className="bg-white border border-gray-100 rounded-2xl p-4 sm:p-5 shadow-sm space-y-4">
            <div>
              <label className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1">QR Type</label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setS({ ...s, mode: "dynamic" })}
                  className={`p-3 rounded-xl border-2 text-left text-sm ${s.mode === "dynamic" ? "border-amber-500 bg-amber-50" : "border-gray-200"}`}
                >
                  <div className="font-black">Dynamic (Recommended)</div>
                  <div className="text-xs text-gray-500">Har bill ka exact amount QR me bhara aata hai</div>
                </button>
                <button
                  type="button"
                  onClick={() => setS({ ...s, mode: "static" })}
                  className={`p-3 rounded-xl border-2 text-left text-sm ${s.mode === "static" ? "border-amber-500 bg-amber-50" : "border-gray-200"}`}
                >
                  <div className="font-black">Apna QR image</div>
                  <div className="text-xs text-gray-500">Bank/PhonePe ka apna QR upload karo; customer amount khud dalega</div>
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1">UPI ID</label>
              <input
                value={s.upiId}
                onChange={e => setS({ ...s, upiId: e.target.value })}
                placeholder="hotel@okaxis"
                autoCapitalize="none"
                className="w-full border-2 border-gray-200 rounded-xl p-2.5 text-sm font-bold focus:border-amber-500 outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1">Name shown to customer</label>
              <input
                value={s.payeeName}
                onChange={e => setS({ ...s, payeeName: e.target.value })}
                className="w-full border-2 border-gray-200 rounded-xl p-2.5 text-sm font-bold focus:border-amber-500 outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1">Apna QR image (optional)</label>
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                disabled={uploading}
                onChange={e => e.target.files?.[0] && upload(e.target.files[0])}
                className="text-sm"
              />
              <p className="mt-1 text-xs text-gray-500">PNG, JPG or WebP · max 5 MB. Static QR customers enter the bill amount themselves.</p>
              {s.staticQrUrl && (
                <button type="button" onClick={() => setS({ ...s, staticQrUrl: "", mode: "dynamic" })} className="block mt-2 text-xs text-red-600 font-bold">
                  Uploaded QR hatao
                </button>
              )}
            </div>

            <button
              onClick={save}
              disabled={saving}
              className="w-full bg-blue-600 text-white py-3 rounded-xl font-bold hover:bg-blue-700 active:scale-95 transition disabled:opacity-60"
            >
              {saving ? "Saving…" : "Save & apply to all bills"}
            </button>
          </div>

          <div className="bg-white border border-gray-100 rounded-2xl p-4 sm:p-5 shadow-sm flex flex-col items-center text-center">
            <div className="text-xs font-bold text-gray-500 uppercase tracking-wider mb-2">Customer ko aisa dikhega</div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={preview} alt="Payment QR preview" className="w-56 h-56 border rounded-xl p-1 bg-white object-contain" />
            <div className="mt-2 text-sm font-bold text-gray-800">{s.payeeName}</div>
            <div className="text-xs font-mono text-gray-500">{s.upiId}</div>
            <p className="text-xs text-gray-500 mt-3">
              {isStaticQr(s)
                ? "Static QR: customer ko bill ka amount khud type karna hoga. Cashier ko 'Pay exact ₹…' dikhta rahega."
                : "Preview me ₹500 ka sample bill hai. Asli bill par uska exact amount aayega."}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
