"use client";

import React, { useEffect, useState, useCallback } from "react";
import { Printer, X, Check, Wifi, WifiOff, Monitor, ChefHat, Receipt, Zap, Search, RefreshCw } from "lucide-react";
import toast from "react-hot-toast";
import {
  PrinterSettings,
  DEFAULT_PRINTER_SETTINGS,
  loadPrinterSettings,
  savePrinterSettings,
  sendTestPrint,
  getQzConnectionStatus,
  detectQzPrinters,
} from "@/lib/printerService";

export function PrinterSettingsPanel({ onSaved }: { onSaved?: (settings: PrinterSettings) => void }) {
  const [settings, setSettings] = useState<PrinterSettings>(DEFAULT_PRINTER_SETTINGS);
  const [testingTarget, setTestingTarget] = useState<"KITCHEN" | "BILLING" | null>(null);
  const [qzStatus, setQzStatus] = useState<"Connected" | "Disconnected">("Disconnected");
  const [detecting, setDetecting] = useState(false);
  const [detectedPrinters, setDetectedPrinters] = useState<string[]>([]);

  const refreshStatus = useCallback(async () => {
    const status = await getQzConnectionStatus();
    setQzStatus(status);
  }, []);

  useEffect(() => {
    setSettings(loadPrinterSettings());
    refreshStatus();
  }, [refreshStatus]);

  const handleDetectPrinters = async () => {
    setDetecting(true);
    try {
      const list = await detectQzPrinters();
      setDetectedPrinters(list);
      setQzStatus("Connected");
      if (list.length === 0) {
        toast("QZ Tray connected, but no printers were found on this system.", { icon: "ℹ️" });
      } else {
        toast.success(`Detected ${list.length} printer${list.length > 1 ? "s" : ""} via QZ Tray`, {
          icon: "🖨️",
        });
      }
    } catch (err: any) {
      console.error("QZ Tray printer detection failed:", err);
      setQzStatus("Disconnected");
      toast.error(`QZ Tray printer detection failed: ${err?.message || String(err)}`);
    } finally {
      setDetecting(false);
    }
  };

  const handleSave = () => {
    const saved = savePrinterSettings(settings);
    setSettings(saved);
    toast.success("Printer settings saved!", { icon: "🖨️" });
    if (onSaved) onSaved(saved);
  };

  const handleTest = async (target: "KITCHEN" | "BILLING") => {
    setTestingTarget(target);
    try {
      const ok = await sendTestPrint(target, settings);
      if (settings.silentBridgeEnabled && ok) {
        setQzStatus("Connected");
      }
    } finally {
      setTestingTarget(null);
      refreshStatus();
    }
  };

  return (
    <div className="space-y-5">
      {/* Silent Print Bridge Mode + QZ Tray WSS 8181 Status */}
      <section className="bg-white rounded-2xl border border-[#e8e1d6] p-4 sm:p-5 space-y-4 shadow-2xs">
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Zap size={16} className="text-amber-600 shrink-0" />
              <h3 className="font-bold text-gray-900 text-sm sm:text-base">
                Silent Print Bridge Mode (QZ Tray)
              </h3>
            </div>
            <p className="text-xs sm:text-sm text-gray-500">
              {settings.silentBridgeEnabled
                ? "ON: Prints silently to both Kitchen & Billing printers via QZ Tray WebSocket (WSS 8181) without browser popup."
                : "OFF: Falls back to standard browser window.print() 80mm slip preview."}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              const next = { ...settings, silentBridgeEnabled: !settings.silentBridgeEnabled };
              setSettings(next);
              savePrinterSettings(next);
            }}
            className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
              settings.silentBridgeEnabled ? "bg-emerald-600" : "bg-gray-300"
            }`}
            role="switch"
            aria-checked={settings.silentBridgeEnabled}
          >
            <span
              className={`pointer-events-none inline-block h-6 w-6 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                settings.silentBridgeEnabled ? "translate-x-5" : "translate-x-0"
              }`}
            />
          </button>
        </div>

        {/* QZ Tray Live Connection Bar + Detect Printers */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-gray-100">
          <div className="flex items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold border ${
                qzStatus === "Connected"
                  ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                  : "bg-gray-100 text-gray-600 border-gray-200"
              }`}
            >
              {qzStatus === "Connected" ? (
                <Wifi size={13} className="text-emerald-600" />
              ) : (
                <WifiOff size={13} className="text-gray-400" />
              )}
              <span>QZ Tray (WSS 8181): {qzStatus}</span>
            </span>
            <button
              type="button"
              onClick={refreshStatus}
              className="p-1.5 rounded-lg text-gray-400 hover:text-gray-700 hover:bg-gray-100 transition"
              title="Refresh QZ Tray status"
            >
              <RefreshCw size={13} />
            </button>
          </div>

          <button
            type="button"
            onClick={handleDetectPrinters}
            disabled={detecting}
            className="px-3.5 py-2 rounded-xl bg-[#1E1B16] hover:bg-black text-amber-300 text-xs font-bold flex items-center justify-center gap-1.5 transition active:scale-95 disabled:opacity-50"
          >
            <Search size={13} />
            <span>{detecting ? "Detecting..." : "Detect Printers"}</span>
          </button>
        </div>

        {detectedPrinters.length > 0 && (
          <div className="bg-amber-50/70 border border-amber-200/80 rounded-xl p-3 space-y-1.5">
            <p className="text-[11px] font-bold text-amber-900">
              Detected System Printers ({detectedPrinters.length}) — click below on either station to assign:
            </p>
            <div className="flex flex-wrap gap-1.5">
              {detectedPrinters.map((p) => (
                <span
                  key={p}
                  className="text-[11px] font-mono bg-white border border-amber-200 text-gray-800 px-2 py-0.5 rounded-md"
                >
                  {p}
                </span>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Optional Billing Counter copy of every KOT */}
      <section className="bg-white rounded-2xl border border-[#e8e1d6] p-4 sm:p-5 shadow-2xs">
        <div className="flex items-center justify-between gap-4">
          <div className="space-y-1">
            <h3 className="font-bold text-gray-900 text-sm sm:text-base">Print Copy of KOT at Billing Counter</h3>
            <p className="text-xs sm:text-sm text-gray-500">
              Sends one KOT copy to the Billing Printer when it differs from the Kitchen Printer.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              const next = { ...settings, printKotAtBillingCounter: !settings.printKotAtBillingCounter };
              setSettings(next);
              savePrinterSettings(next);
            }}
            className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
              settings.printKotAtBillingCounter ? "bg-emerald-600" : "bg-gray-300"
            }`}
            role="switch"
            aria-checked={settings.printKotAtBillingCounter}
            aria-label="Print Copy of KOT at Billing Counter"
          >
            <span
              className={`pointer-events-none inline-block h-6 w-6 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                settings.printKotAtBillingCounter ? "translate-x-5" : "translate-x-0"
              }`}
            />
          </button>
        </div>
      </section>

      {/* Station 1: Kitchen Printer */}
      <section className="bg-white rounded-2xl border border-[#e8e1d6] p-4 sm:p-5 space-y-3 shadow-2xs">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-xl bg-amber-100 text-amber-800 flex items-center justify-center shrink-0">
            <ChefHat size={17} />
          </div>
          <div>
            <h3 className="font-bold text-gray-900 text-sm sm:text-base">
              Kitchen Printer Target
            </h3>
            <p className="text-xs text-gray-500">
              Prints the Kitchen KOT copy when an order is punched.
            </p>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row gap-2">
          <input
            type="text"
            value={settings.kitchenPrinter}
            onChange={(e) => setSettings({ ...settings, kitchenPrinter: e.target.value })}
            placeholder="Kitchen_Printer"
            className="flex-1 border border-gray-300 rounded-xl px-3 py-2.5 text-sm font-mono text-gray-900 focus:outline-none focus:ring-2 focus:ring-amber-500"
          />
          <button
            type="button"
            onClick={() => handleTest("KITCHEN")}
            disabled={testingTarget !== null}
            className="px-4 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 transition active:scale-95 disabled:opacity-50 shrink-0"
          >
            <Printer size={14} />
            <span>{testingTarget === "KITCHEN" ? "Testing..." : "Test Print"}</span>
          </button>
        </div>

        {detectedPrinters.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 pt-1">
            <span className="text-[11px] font-semibold text-gray-500">Select:</span>
            {detectedPrinters.map((p) => (
              <button
                key={`k-${p}`}
                type="button"
                onClick={() => setSettings({ ...settings, kitchenPrinter: p })}
                className={`text-[11px] font-mono px-2.5 py-1 rounded-lg border transition ${
                  settings.kitchenPrinter === p
                    ? "bg-amber-600 text-white border-amber-600 font-bold"
                    : "bg-gray-50 text-gray-700 border-gray-200 hover:border-amber-400"
                }`}
              >
                {p}
              </button>
            ))}
          </div>
        )}
      </section>

      {/* Station 2: Billing Counter Printer */}
      <section className="bg-white rounded-2xl border border-[#e8e1d6] p-4 sm:p-5 space-y-3 shadow-2xs">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-xl bg-emerald-100 text-emerald-800 flex items-center justify-center shrink-0">
            <Receipt size={17} />
          </div>
          <div>
            <h3 className="font-bold text-gray-900 text-sm sm:text-base">
              Billing Counter Printer Target
            </h3>
            <p className="text-xs text-gray-500">
              Prints final bills and the optional KOT counter copy.
            </p>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row gap-2">
          <input
            type="text"
            value={settings.billingPrinter}
            onChange={(e) => setSettings({ ...settings, billingPrinter: e.target.value })}
            placeholder="Billing_Printer"
            className="flex-1 border border-gray-300 rounded-xl px-3 py-2.5 text-sm font-mono text-gray-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
          />
          <button
            type="button"
            onClick={() => handleTest("BILLING")}
            disabled={testingTarget !== null}
            className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 transition active:scale-95 disabled:opacity-50 shrink-0"
          >
            <Monitor size={14} />
            <span>{testingTarget === "BILLING" ? "Testing..." : "Test Print"}</span>
          </button>
        </div>

        {detectedPrinters.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 pt-1">
            <span className="text-[11px] font-semibold text-gray-500">Select:</span>
            {detectedPrinters.map((p) => (
              <button
                key={`b-${p}`}
                type="button"
                onClick={() => setSettings({ ...settings, billingPrinter: p })}
                className={`text-[11px] font-mono px-2.5 py-1 rounded-lg border transition ${
                  settings.billingPrinter === p
                    ? "bg-emerald-600 text-white border-emerald-600 font-bold"
                    : "bg-gray-50 text-gray-700 border-gray-200 hover:border-emerald-400"
                }`}
              >
                {p}
              </button>
            ))}
          </div>
        )}
      </section>

      <div className="flex items-center justify-end gap-2 pt-1">
        <button
          type="button"
          onClick={handleSave}
          className="w-full sm:w-auto px-6 py-3 rounded-xl bg-[#1E1B16] hover:bg-black text-white text-xs sm:text-sm font-bold flex items-center justify-center gap-2 transition active:scale-95 shadow-sm"
        >
          <Check size={16} />
          <span>Save Printer Settings</span>
        </button>
      </div>
    </div>
  );
}

export default function PrinterSettingsModal({
  isOpen,
  onClose,
}: {
  isOpen: boolean;
  onClose: () => void;
}) {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
      <div className="bg-[#F8F5F0] w-full max-w-xl rounded-3xl shadow-2xl border border-[#e8e1d6] overflow-hidden my-auto">
        <div className="bg-[#1E1B16] text-white px-5 py-4 flex items-center justify-between border-b border-white/10">
          <div className="flex items-center gap-2.5">
            <Printer size={18} className="text-amber-400" />
            <div>
              <h2 className="font-bold text-base">Printer Settings (QZ Tray WSS 8181)</h2>
              <p className="text-[11px] text-amber-200/70">
                Configure separate Kitchen & Billing Counter thermal printers
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-gray-400 hover:text-white hover:bg-white/10 transition"
          >
            <X size={18} />
          </button>
        </div>

        <div className="p-4 sm:p-5 max-h-[80vh] overflow-y-auto">
          <PrinterSettingsPanel onSaved={onClose} />
        </div>
      </div>
    </div>
  );
}
