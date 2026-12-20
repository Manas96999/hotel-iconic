import { BRAND } from "@/lib/brand";
import toast from "react-hot-toast";
import React from "react";

export interface PrinterSettings {
  kitchenPrinter: string;
  billingPrinter: string;
  silentBridgeEnabled: boolean;
  printKotAtBillingCounter: boolean;
}

export type PrintType = "kot" | "bill";
type QzPrintData =
  | string
  | { type: "html"; format: "plain"; data: string };

export const DEFAULT_PRINTER_SETTINGS: PrinterSettings = {
  kitchenPrinter: "Kitchen_Printer",
  billingPrinter: "Billing_Printer",
  silentBridgeEnabled: false,
  printKotAtBillingCounter: true,
};

const STORAGE_KEY = "wb_printer_settings";
const KOT_PRINT_TRACKER_KEY = "wb_kot_print_tracker_v1";
const POS_KOT_INTENTS_KEY = "wb_pos_kot_intents_v1";
const KOT_PRINT_PENDING_TTL_MS = 2 * 60 * 1000;
const KOT_PRINT_RETRY_DELAY_MS = 30 * 1000;
const POS_KOT_INTENT_TTL_MS = 3 * 60 * 1000;
let qzSecurityConfigured = false;

type KotPrintRecord = {
  state: "pending" | "printed" | "failed";
  updatedAt: number;
  retryAt?: number;
  kitchenPrinted?: boolean;
  billingPrinted?: boolean;
};

function readKotPrintTracker(): Record<string, KotPrintRecord> {
  if (typeof window === "undefined") return {};
  try {
    const value = JSON.parse(localStorage.getItem(KOT_PRINT_TRACKER_KEY) || "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

function writeKotPrintRecord(orderId: string, record: KotPrintRecord): void {
  if (typeof window === "undefined") return;
  try {
    const records = readKotPrintTracker();
    records[orderId] = record;
    const recent = Object.entries(records)
      .sort((a, b) => b[1].updatedAt - a[1].updatedAt)
      .slice(0, 500);
    localStorage.setItem(KOT_PRINT_TRACKER_KEY, JSON.stringify(Object.fromEntries(recent)));
  } catch (err) {
    console.warn("KOT print tracker could not be saved:", err);
  }
}

export function shouldRetryKotPrint(orderId: string | number): boolean {
  const record = readKotPrintTracker()[String(orderId)];
  return record?.state === "failed" && Number(record.retryAt || 0) <= Date.now();
}

export function shouldAttemptKotPrint(orderId: string | number): boolean {
  const record = readKotPrintTracker()[String(orderId)];
  if (!record) return true;
  if (record.state === "printed") return false;
  if (record.state === "pending" && Date.now() - record.updatedAt < KOT_PRINT_PENDING_TTL_MS) return false;
  return record.state === "failed" && Number(record.retryAt || 0) <= Date.now();
}

export function markKotPrintSkipped(orderId: string | number): void {
  const id = String(orderId ?? "").trim();
  if (!id) return;
  writeKotPrintRecord(id, {
    state: "printed",
    updatedAt: Date.now(),
  });
}

export function registerPosKotIntent(clientKey: string): void {
  if (typeof window === "undefined") return;
  try {
    const now = Date.now();
    const raw = JSON.parse(localStorage.getItem(POS_KOT_INTENTS_KEY) || "{}");
    const intents = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
    for (const [key, timestamp] of Object.entries(intents)) {
      if (now - Number(timestamp) > POS_KOT_INTENT_TTL_MS) delete intents[key];
    }
    intents[clientKey] = now;
    localStorage.setItem(POS_KOT_INTENTS_KEY, JSON.stringify(intents));
  } catch (err) {
    console.warn("POS KOT intent could not be saved:", err);
  }
}

export function clearPosKotIntent(clientKey: string): void {
  if (typeof window === "undefined") return;
  try {
    const raw = JSON.parse(localStorage.getItem(POS_KOT_INTENTS_KEY) || "{}");
    if (raw && typeof raw === "object" && !Array.isArray(raw)) {
      delete raw[clientKey];
      localStorage.setItem(POS_KOT_INTENTS_KEY, JSON.stringify(raw));
    }
  } catch {}
}

export function hasPosKotIntent(clientKey: unknown): boolean {
  if (typeof window === "undefined" || !clientKey) return false;
  try {
    const raw = JSON.parse(localStorage.getItem(POS_KOT_INTENTS_KEY) || "{}");
    const timestamp = Number(raw?.[String(clientKey)] || 0);
    return timestamp > 0 && Date.now() - timestamp <= POS_KOT_INTENT_TTL_MS;
  } catch {
    return false;
  }
}

function claimKotPrint(orderId: string): boolean {
  const records = readKotPrintTracker();
  const record = records[orderId];
  const now = Date.now();
  if (record?.state === "printed") return false;
  if (record?.state === "pending" && now - record.updatedAt < KOT_PRINT_PENDING_TTL_MS) return false;
  if (record?.state === "failed" && Number(record.retryAt || 0) > now) return false;
  writeKotPrintRecord(orderId, { ...record, state: "pending", updatedAt: now });
  return true;
}

function markKotDestinationPrinted(orderId: string, destination: "kitchen" | "billing"): void {
  const current = readKotPrintTracker()[orderId] || { state: "pending" as const, updatedAt: Date.now() };
  const updated: KotPrintRecord = {
    ...current,
    state: "pending",
    updatedAt: Date.now(),
    ...(destination === "kitchen" ? { kitchenPrinted: true } : { billingPrinted: true }),
  };
  if (updated.kitchenPrinted && updated.billingPrinted) {
    updated.state = "printed";
    delete updated.retryAt;
  }
  writeKotPrintRecord(orderId, updated);
}

function markKotPrintFailed(orderId: string): void {
  const now = Date.now();
  const current = readKotPrintTracker()[orderId] || { updatedAt: now };
  writeKotPrintRecord(orderId, {
    ...current,
    state: "failed",
    updatedAt: now,
    retryAt: now + KOT_PRINT_RETRY_DELAY_MS,
  });
}

function completeKotPrint(orderId: string): void {
  const now = Date.now();
  const current = readKotPrintTracker()[orderId] || { updatedAt: now };
  writeKotPrintRecord(orderId, { ...current, state: "printed", updatedAt: now, retryAt: undefined });
}

function getErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === "string") return err;
  try {
    return JSON.stringify(err);
  } catch {
    return String(err);
  }
}

export function loadPrinterSettings(): PrinterSettings {
  if (typeof window === "undefined") return { ...DEFAULT_PRINTER_SETTINGS };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PRINTER_SETTINGS };
    const parsed = JSON.parse(raw);
    return {
      kitchenPrinter:
        String(parsed.kitchenPrinter || DEFAULT_PRINTER_SETTINGS.kitchenPrinter).trim() ||
        DEFAULT_PRINTER_SETTINGS.kitchenPrinter,
      billingPrinter:
        String(parsed.billingPrinter || DEFAULT_PRINTER_SETTINGS.billingPrinter).trim() ||
        DEFAULT_PRINTER_SETTINGS.billingPrinter,
      silentBridgeEnabled: Boolean(parsed.silentBridgeEnabled),
      printKotAtBillingCounter: parsed.printKotAtBillingCounter !== false,
    };
  } catch {
    return { ...DEFAULT_PRINTER_SETTINGS };
  }
}

export function savePrinterSettings(settings: PrinterSettings): PrinterSettings {
  const clean: PrinterSettings = {
    kitchenPrinter: settings.kitchenPrinter.trim() || DEFAULT_PRINTER_SETTINGS.kitchenPrinter,
    billingPrinter: settings.billingPrinter.trim() || DEFAULT_PRINTER_SETTINGS.billingPrinter,
    silentBridgeEnabled: Boolean(settings.silentBridgeEnabled),
    printKotAtBillingCounter: settings.printKotAtBillingCounter !== false,
  };
  if (typeof window !== "undefined") {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(clean));
    } catch {}
  }
  return clean;
}

/**
 * Safely loads qz-tray on the client side only (avoids Next.js SSR `window is not defined` errors)
 * and configures the production certificate and server-side SHA-512 signature promises.
 * Certificate/signing failures fall back to unsigned mode so QZ Tray can still connect.
 */
export async function getQzTray(): Promise<any> {
  if (typeof window === "undefined") {
    throw new Error("QZ Tray is only available in browser environments");
  }
  const mod = await import("qz-tray");
  const qz = mod.default || mod;

  if (!qzSecurityConfigured) {
    qz.security.setCertificatePromise(
      (resolve: (certificate?: string) => void) => {
        fetch(`/digital-certificate.txt?ts=${Date.now()}`, { cache: "no-store" })
          .then((response) => {
            if (!response.ok) {
              throw new Error(`Certificate request failed (${response.status})`);
            }
            return response.text();
          })
          .then((certificate) => {
            const cleanCertificate = certificate.trim();
            const isCertificate =
              cleanCertificate.startsWith("-----BEGIN CERTIFICATE-----") &&
              cleanCertificate.endsWith("-----END CERTIFICATE-----");
            if (!isCertificate) {
              throw new Error("digital-certificate.txt is missing or still a placeholder");
            }
            resolve(cleanCertificate);
          })
          .catch((err) => {
            console.warn("QZ Tray certificate unavailable; using unsigned mode:", err);
            resolve();
          });
      },
    );
    qz.security.setSignatureAlgorithm("SHA512");
    qz.security.setSignaturePromise(
      (toSign: string) => (resolve: (signature?: string) => void) => {
        fetch("/api/qz-sign", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ toSign }),
        })
          .then(async (response) => {
            const body = await response.json();
            if (!response.ok) {
              throw new Error(body.error || `Signing request failed (${response.status})`);
            }
            if (typeof body.signature !== "string") {
              throw new Error("Signing response did not contain a signature");
            }
            resolve(body.signature);
          })
          .catch((err) => {
            console.warn("QZ Tray signing unavailable; using unsigned mode:", err);
            resolve();
          });
      },
    );
    qzSecurityConfigured = true;
  }

  return qz;
}

export async function getQzConnectionStatus(): Promise<"Connected" | "Disconnected"> {
  if (typeof window === "undefined") return "Disconnected";
  try {
    const qz = await getQzTray();
    return qz.websocket.isActive() ? "Connected" : "Disconnected";
  } catch (err) {
    console.error("QZ Tray connection status failed:", err);
    return "Disconnected";
  }
}

export async function connectQzTray(): Promise<boolean> {
  try {
    const qz = await getQzTray();
    if (!qz.websocket.isActive()) {
      await qz.websocket.connect();
    }
    return qz.websocket.isActive();
  } catch (err) {
    console.error("QZ Tray connection failed:", err);
    throw err;
  }
}

export async function detectQzPrinters(): Promise<string[]> {
  try {
    const qz = await getQzTray();
    if (!qz.websocket.isActive()) {
      await qz.websocket.connect();
    }
    const printers = await qz.printers.find();
    return Array.isArray(printers) ? printers : printers ? [String(printers)] : [];
  } catch (err) {
    console.error("QZ Tray printer detection failed:", err);
    throw err;
  }
}

const QZ_PRINTER_CACHE_TTL_MS = 60 * 1000;
let cachedQzPrinters: string[] | null = null;
let cachedQzPrintersAt = 0;

function invalidateQzPrinterCache(): void {
  cachedQzPrinters = null;
  cachedQzPrintersAt = 0;
}

async function getQzPrintersCached(qz: any, forceRefresh = false): Promise<string[]> {
  const now = Date.now();
  if (!forceRefresh && cachedQzPrinters && now - cachedQzPrintersAt < QZ_PRINTER_CACHE_TTL_MS) {
    return cachedQzPrinters;
  }
  const availablePrinters = await qz.printers.find();
  const printerList = Array.isArray(availablePrinters)
    ? availablePrinters.map((printer: unknown) => String(printer))
    : availablePrinters
      ? [String(availablePrinters)]
      : [];
  cachedQzPrinters = printerList;
  cachedQzPrintersAt = Date.now();
  return printerList;
}

export async function printViaQZTray(
  type: PrintType,
  printData: QzPrintData,
  destination?: "kitchen" | "billing",
): Promise<void> {
  const settings = loadPrinterSettings();
  const resolvedDestination = destination || (type === "kot" ? "kitchen" : "billing");
  if (type === "bill" && resolvedDestination !== "billing") {
    throw new Error("Final bills can only be routed to the Billing Printer");
  }
  const resolvedPrinterName = resolvedDestination === "kitchen"
    ? settings.kitchenPrinter
    : settings.billingPrinter;

  let qz: any = null;
  try {
    qz = await getQzTray();
    if (!qz.websocket.isActive()) {
      await qz.websocket.connect();
    }

    // Resolve from the cached printer list (60s TTL); if missing, refresh once before failing.
    const normalizedTarget = resolvedPrinterName.trim().toLowerCase();
    let printerList = await getQzPrintersCached(qz);
    let foundPrinter = printerList.find(
      (printer: string) => printer.trim().toLowerCase() === normalizedTarget,
    );
    if (!foundPrinter) {
      invalidateQzPrinterCache();
      printerList = await getQzPrintersCached(qz, true);
      foundPrinter = printerList.find(
        (printer: string) => printer.trim().toLowerCase() === normalizedTarget,
      );
    }
    if (!foundPrinter) {
      throw new Error(
        `Configured ${type === "kot" ? "Kitchen" : "Billing"} printer "${resolvedPrinterName}" was not found. Print cancelled to prevent routing to another printer.`,
      );
    }

    const config = qz.configs.create(foundPrinter);
    console.info(
      `[PRINT ROUTING] type=${type === "kot" ? "KOT" : "BILL"} -> ${foundPrinter}`,
    );
    await qz.print(config, [printData]);
  } catch (err) {
    invalidateQzPrinterCache();
    if (qz) {
      try {
        await getQzPrintersCached(qz, true);
      } catch {}
    }
    console.error("QZ Tray printing failed:", err);
    throw err;
  }
}

export interface KotLineItem {
  name: string;
  qty: number;
  price: number;
  note?: string;
  oldQty?: number;
  modified?: boolean;
}

export interface KotPayload {
  orderNumber: string | number;
  tableNumber: string;
  items: KotLineItem[];
  notes?: string;
  captain?: string;
  timestamp?: string;
  returnPath?: string;
  kotType?: "normal" | "running" | "modified";
  orderType?: string;
}

export interface FinalBillPayload {
  invoiceNumber: string;
  tableNumber: string;
  timestamp: string;
  items: Array<{ name: string; qty: number; price: number }>;
  subtotal: number;
  discount?: number;
  tax?: number;
  serviceCharge?: number;
  grandTotal: number;
  paymentMethod?: string;
}

function escapeHtml(str: any): string {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function formatTableLabel(tableNumber: string): string {
  const clean = String(tableNumber || "").trim();
  if (/^(Swiggy|Zomato|Takeaway)/i.test(clean)) {
    return clean.toUpperCase();
  }
  return `TABLE ${clean}`;
}

function formatTimestamp(ts?: string): string {
  const d = ts ? new Date(ts) : new Date();
  if (isNaN(d.getTime())) {
    return new Date().toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: true });
  }
  return d.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: true });
}

function formatPrintQty(qty: unknown): string {
  const num = Number(qty);
  if (!Number.isFinite(num)) return "0";
  return String(Math.round(num * 1000) / 1000);
}

function formatKotDateTime(ts?: string): string {
  const d = ts ? new Date(ts) : new Date();
  const valid = isNaN(d.getTime()) ? new Date() : d;
  const dd = String(valid.getDate()).padStart(2, "0");
  const mm = String(valid.getMonth() + 1).padStart(2, "0");
  const yy = String(valid.getFullYear()).slice(-2);
  const hh = String(valid.getHours()).padStart(2, "0");
  const min = String(valid.getMinutes()).padStart(2, "0");
  return `${dd}/${mm}/${yy} ${hh}:${min}`;
}

function resolveKotHeader(payload: KotPayload) {
  const cleanTable = String(payload.tableNumber || "").trim();
  const isDelivery = /^(Swiggy|Zomato|Takeaway)/i.test(cleanTable);
  const orderType = payload.orderType || (isDelivery ? cleanTable : "Dine In");
  const tableNoLine = isDelivery ? cleanTable : `Table No: ${cleanTable}`;
  const dateTimeStr = formatKotDateTime(payload.timestamp);
  const kotType = payload.kotType || "normal";
  return { orderType, tableNoLine, dateTimeStr, kotType };
}

export function computeKotSubtotal(items: KotLineItem[]): number {
  return items.reduce((sum, item) => sum + (Number(item.price) || 0) * (Number(item.qty) || 0), 0);
}

/**
 * Job 1 (target: "KITCHEN") - Browser HTML 80mm fallback:
 * Clean 80mm thermal Kitchen KOT containing ONLY Order/KOT number,
 * Table number / Order type, Timestamp, Item names, Quantities, and Chef notes/modifiers.
 * NO prices or tax are shown on the Kitchen KOT.
 */
export function buildKitchenKotHtml(payload: KotPayload): string {
  const tableLabel = formatTableLabel(payload.tableNumber);
  const returnPath = payload.returnPath || "/pos";
  const { orderType, tableNoLine, dateTimeStr, kotType } = resolveKotHeader(payload);

  const headingTitle =
    kotType === "modified"
      ? "MODIFIED/UPDATED KOT"
      : kotType === "running"
        ? "Running Table"
        : "*** KITCHEN KOT ***";

  const rows = payload.items
    .map((item) => {
      const isMod = Boolean(item.modified || (typeof item.oldQty === "number" && item.oldQty !== item.qty));
      const label = isMod
        ? `${Number(item.qty) <= 0 ? "[Cancelled]" : "[Modified]"} ${item.name}`
        : item.name;
      const noteText = item.note ? escapeHtml(item.note) : "--";
      return `
      <tr style="border-bottom:1px dashed #000;">
        <td style="padding:5px 4px 3px 0; font-size:13.5px; font-weight:800; vertical-align:top;">${escapeHtml(label)}</td>
        <td style="padding:5px 4px 3px 4px; font-size:12px; font-weight:700; color:#000; vertical-align:top; text-align:left;">${noteText}</td>
        <td style="padding:5px 0 3px 4px; font-size:14px; font-weight:900; vertical-align:top; text-align:right; white-space:nowrap;">${escapeHtml(formatPrintQty(item.qty))}</td>
      </tr>
      ${
        isMod && typeof item.oldQty === "number"
          ? `
      <tr style="border-bottom:1px dashed #000;">
        <td style="padding:2px 4px 6px 10px; font-size:11px; font-weight:700;">Change<br/>Quantity</td>
        <td style="padding:2px 4px 6px 4px; font-size:11px; font-weight:700;">Old<br/>${escapeHtml(formatPrintQty(item.oldQty))}</td>
        <td style="padding:2px 0 6px 4px; font-size:11px; font-weight:900; text-align:right;">New<br/>${escapeHtml(formatPrintQty(item.qty))}</td>
      </tr>`
          : ""
      }`;
    })
    .join("");

  return `<!DOCTYPE html>
<html>
  <head>
    <title>${escapeHtml(headingTitle)} #${escapeHtml(payload.orderNumber)} - ${escapeHtml(tableLabel)}</title>
    <style>
      @page { margin: 0; size: 80mm auto; }
      @media print { .no-print { display: none !important; } }
      body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, monospace; width: 72mm; margin: 0 auto; padding: 10px; font-size: 13.5px; font-weight: 800; color: #000; }
      .center { text-align: center; }
      .bold { font-weight: 900; }
      .divider { border-bottom: 1.5px dashed #000; margin: 7px 0; }
      table { width: 100%; border-collapse: collapse; }
      th { font-size: 12px; font-weight: 900; text-align: left; padding: 4px 0; border-bottom: 1.5px dashed #000; }
    </style>
  </head>
  <body>
    <div class="no-print" style="position: sticky; top: 0; background: #1E1B16; padding: 10px 8px; margin: -10px -10px 10px -10px; display: flex; gap: 8px; justify-content: space-between; align-items: center; z-index: 9999; border-bottom: 2px solid #555;">
      <button onclick="handleBackOrClose()" style="background: #ef4444; color: white; border: none; padding: 8px 12px; border-radius: 6px; font-weight: bold; font-size: 12px; cursor: pointer;">
        &larr; Back
      </button>
      <span style="color:#fbbf24; font-weight:bold; font-size:11px;">KITCHEN COPY</span>
      <button onclick="window.print()" style="background: #ea580c; color: white; border: none; padding: 8px 14px; border-radius: 6px; font-weight: bold; font-size: 12px; cursor: pointer;">
        Print Kitchen KOT
      </button>
    </div>
    <div class="center bold" style="font-size:15px; letter-spacing: 0.4px;">${escapeHtml(headingTitle)}</div>
    ${kotType === "modified" ? `<div class="center" style="font-size:11px; font-weight:700; margin-top:2px;">On ${escapeHtml(dateTimeStr)}</div>` : ""}
    <div class="center" style="font-size:11px; margin-top:2px;">${escapeHtml(dateTimeStr)}</div>
    <div class="center bold" style="font-size:14px; margin-top:2px;">KOT - ${escapeHtml(payload.orderNumber)}</div>
    <div class="center bold" style="font-size:12px; margin-top:2px;">${escapeHtml(orderType)}</div>
    <div class="center bold" style="font-size:14px; margin-top:2px;">${escapeHtml(tableNoLine)}</div>
    ${kotType === "normal" ? `<div class="center" style="font-size:11px; font-weight:700; color:#000; margin-top:2px;">${escapeHtml(BRAND.upperName)}${payload.captain ? ` • ${escapeHtml(payload.captain)}` : ""}</div>` : ""}
    <div class="divider"></div>
    <table>
      <thead>
        <tr>
          <th style="width:52%;">Item</th>
          <th style="width:30%;">Special Note</th>
          <th style="width:18%; text-align:right;">Qty.</th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>
    ${
      payload.notes
        ? `
    <div class="divider"></div>
    <div style="font-weight:bold; font-size:12px; padding: 6px; background: #eee; border-left: 3px solid #000;">
      CHEF NOTE: <span style="font-weight:900;">${escapeHtml(payload.notes.toUpperCase())}</span>
    </div>`
        : ""
    }
    <div class="divider"></div>
    <div class="center" style="font-size:10px; font-weight:bold;">Kitchen Dispatch • No Prices</div>
    <script>
      function handleBackOrClose() {
        try { if (window.opener && !window.opener.closed) { window.close(); return; } } catch(e) {}
        try { window.close(); } catch(e) {}
        setTimeout(function() {
          if (window.history.length > 1) { window.history.back(); }
          else { window.location.href = '${escapeHtml(returnPath)}'; }
        }, 100);
      }
      window.onload = function() {
        window.focus();
        setTimeout(function() { try { window.print(); } catch(e) {} }, 250);
      };
      window.onafterprint = function() {
        if (window.opener) {
          setTimeout(function() { try { window.close(); } catch(e) {} }, 400);
        }
      };
    </script>
  </body>
</html>`;
}

/**
 * Job 2 (target: "BILLING") - Browser HTML 80mm fallback:
 * Clean 80mm thermal Billing/Counter KOT copy containing Order/KOT number,
 * Table number, Timestamp, item names, quantities, and notes only. No prices or amounts.
 */
export function buildBillingKotHtml(payload: KotPayload): string {
  const tableLabel = formatTableLabel(payload.tableNumber);
  const returnPath = payload.returnPath || "/pos";
  const { orderType, tableNoLine, dateTimeStr, kotType } = resolveKotHeader(payload);

  const headingTitle =
    kotType === "modified"
      ? "MODIFIED/UPDATED KOT"
      : kotType === "running"
        ? "Running Table"
        : "*** COUNTER KOT COPY ***";

  const rows = payload.items
    .map((item) => {
      const qty = Number(item.qty) || 0;
      const isMod = Boolean(item.modified || (typeof item.oldQty === "number" && item.oldQty !== item.qty));
      const label = isMod
        ? `${qty <= 0 ? "[Cancelled]" : "[Modified]"} ${item.name}`
        : item.name;
      const noteText = item.note ? escapeHtml(item.note) : "--";
      return `
      <tr style="border-bottom:1px dashed #000;">
        <td style="padding:5px 4px 3px 0; font-size:13.5px; font-weight:800; vertical-align:top;">${escapeHtml(label)}</td>
        <td style="padding:5px 4px 3px 4px; font-size:12px; font-weight:700; color:#000; vertical-align:top;">${noteText}</td>
        <td style="padding:5px 0 3px 4px; font-size:14px; font-weight:900; vertical-align:top; text-align:right; white-space:nowrap;">${escapeHtml(formatPrintQty(qty))}</td>
      </tr>
      ${
        isMod && typeof item.oldQty === "number"
          ? `
      <tr style="border-bottom:1px dashed #000;">
        <td style="padding:2px 4px 6px 10px; font-size:11px; font-weight:700;">Change<br/>Quantity</td>
        <td style="padding:2px 4px 6px 4px; font-size:11px; font-weight:700;">Old<br/>${escapeHtml(formatPrintQty(item.oldQty))}</td>
        <td style="padding:2px 0 6px 4px; font-size:11px; font-weight:900; text-align:right;">New<br/>${escapeHtml(formatPrintQty(qty))}</td>
      </tr>`
          : ""
      }`;
    })
    .join("");

  return `<!DOCTYPE html>
<html>
  <head>
    <title>BILLING KOT #${escapeHtml(payload.orderNumber)} - ${escapeHtml(tableLabel)}</title>
    <style>
      @page { margin: 0; size: 80mm auto; }
      @media print { .no-print { display: none !important; } }
      body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, monospace; width: 72mm; margin: 0 auto; padding: 10px; font-size: 13.5px; font-weight: 800; color: #000; }
      .center { text-align: center; }
      .bold { font-weight: 900; }
      .divider { border-bottom: 1.5px dashed #000; margin: 7px 0; }
      table { width: 100%; border-collapse: collapse; }
      th { font-size: 12px; font-weight: 900; text-align: left; padding: 4px 0; border-bottom: 1.5px dashed #000; }
    </style>
  </head>
  <body>
    <div class="no-print" style="position: sticky; top: 0; background: #1E1B16; padding: 10px 8px; margin: -10px -10px 10px -10px; display: flex; gap: 8px; justify-content: space-between; align-items: center; z-index: 9999; border-bottom: 2px solid #555;">
      <button onclick="handleBackOrClose()" style="background: #ef4444; color: white; border: none; padding: 8px 12px; border-radius: 6px; font-weight: bold; font-size: 12px; cursor: pointer;">
        &larr; Back
      </button>
      <span style="color:#34d399; font-weight:bold; font-size:11px;">BILLING COPY</span>
      <button onclick="window.print()" style="background: #059669; color: white; border: none; padding: 8px 14px; border-radius: 6px; font-weight: bold; font-size: 12px; cursor: pointer;">
        Print Billing KOT
      </button>
    </div>
    <div class="center bold" style="font-size:15px; letter-spacing: 0.4px;">${escapeHtml(headingTitle)}</div>
    ${kotType === "modified" ? `<div class="center" style="font-size:11px; font-weight:700; margin-top:2px;">On ${escapeHtml(dateTimeStr)}</div>` : ""}
    <div class="center" style="font-size:11px; margin-top:2px;">${escapeHtml(dateTimeStr)}</div>
    <div class="center bold" style="font-size:14px; margin-top:2px;">KOT - ${escapeHtml(payload.orderNumber)}</div>
    <div class="center bold" style="font-size:12px; margin-top:2px;">${escapeHtml(orderType)}</div>
    <div class="center bold" style="font-size:14px; margin-top:2px;">${escapeHtml(tableNoLine)}</div>
    <div class="divider"></div>
    <table>
      <thead>
        <tr>
          <th style="width:52%;">Item</th>
          <th style="width:30%;">Special Note</th>
          <th style="width:18%; text-align:right;">Qty.</th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>
    ${
      payload.notes
        ? `
    <div style="font-size:11px; margin-top:4px; padding:4px; background:#f3f3f3; border-left:2px solid #000;">
      Note: ${escapeHtml(payload.notes)}
    </div>`
        : ""
    }
    <div class="divider"></div>
    <div class="center" style="font-size:10px;">Billing Counter Copy • Provisional KOT</div>
    <script>
      function handleBackOrClose() {
        try { if (window.opener && !window.opener.closed) { window.close(); return; } } catch(e) {}
        try { window.close(); } catch(e) {}
        setTimeout(function() {
          if (window.history.length > 1) { window.history.back(); }
          else { window.location.href = '${escapeHtml(returnPath)}'; }
        }, 100);
      }
      window.onload = function() {
        window.focus();
        setTimeout(function() { try { window.print(); } catch(e) {} }, 250);
      };
      window.onafterprint = function() {
        if (window.opener) {
          setTimeout(function() { try { window.close(); } catch(e) {} }, 400);
        }
      };
    </script>
  </body>
</html>`;
}

function centerLine(text: string, width = 42): string {
  const clean = text.trim();
  if (clean.length >= width) return clean;
  const pad = Math.floor((width - clean.length) / 2);
  return " ".repeat(pad) + clean;
}

function formatEscPosKotItems(items: KotLineItem[]): string[] {
  const out: string[] = [];
  for (const item of items) {
    const qtyNum = Number(item.qty) || 0;
    const isMod = Boolean(item.modified || (typeof item.oldQty === "number" && item.oldQty !== item.qty));
    const baseName = isMod
      ? `${qtyNum <= 0 ? "[Cancelled]" : "[Modified]"} ${item.name}`
      : item.name;
    const rawNote = String(item.note || "").trim();
    const note = (rawNote || "--").slice(0, 12);
    const qtyStr = formatPrintQty(qtyNum);
    const namePart = baseName.slice(0, 22).padEnd(22);
    const notePart = note.padEnd(13);
    out.push(`${namePart} ${notePart} ${qtyStr.padStart(5)}`);
    if (baseName.length > 22) {
      out.push(`  ${baseName.slice(22, 60)}`);
    }
    if (rawNote.length > 12) {
      out.push(`  Note: ${rawNote.slice(12, 80)}`);
    }
    if (isMod && typeof item.oldQty === "number") {
      out.push(`  Change        Old        New`);
      out.push(`  Quantity      ${formatPrintQty(item.oldQty).padEnd(10)} ${qtyStr}`);
    }
  }
  return out;
}

/**
 * 80mm ESC/POS raw text payload for Kitchen Printer (NO prices, includes paper cut \x1D\x56\x00)
 */
export function buildKitchenEscPosText(payload: KotPayload): string {
  const { orderType, tableNoLine, dateTimeStr, kotType } = resolveKotHeader(payload);
  const headingTitle =
    kotType === "modified"
      ? "MODIFIED/UPDATED KOT"
      : kotType === "running"
        ? "Running Table"
        : "*** KITCHEN KOT ***";

  const lines = [
    "\x1B\x40\x1B\x45\x01", // ESC @ initialize printer + ESC E 1 bold/emphasized ON
    centerLine(headingTitle),
    ...(kotType === "modified" ? [centerLine(`On ${dateTimeStr}`)] : []),
    centerLine(dateTimeStr),
    centerLine(`KOT - ${payload.orderNumber}`),
    centerLine(orderType),
    centerLine(tableNoLine),
    ...(kotType === "normal" ? [centerLine(BRAND.upperName)] : []),
    "------------------------------------------",
    "Item                   Special Note   Qty.",
    "------------------------------------------",
    ...formatEscPosKotItems(payload.items),
    ...(payload.notes
      ? ["------------------------------------------", `CHEF NOTE: ${payload.notes.toUpperCase()}`]
      : []),
    "------------------------------------------",
    centerLine("Kitchen Dispatch - No Prices"),
    "\n\n\n\n\x1B\x45\x00",
    "\x1D\x56\x00", // GS V 0 full paper cut
  ].filter((l) => l !== "");
  return lines.join("\n");
}

/**
 * 80mm ESC/POS raw text payload for Billing Counter KOT (no prices, includes paper cut \x1D\x56\x00)
 */
export function buildBillingEscPosText(payload: KotPayload): string {
  const { orderType, tableNoLine, dateTimeStr, kotType } = resolveKotHeader(payload);
  const headingTitle =
    kotType === "modified"
      ? "MODIFIED/UPDATED KOT"
      : kotType === "running"
        ? "Running Table"
        : "*** COUNTER KOT COPY ***";

  const lines = [
    "\x1B\x40\x1B\x45\x01", // ESC @ initialize printer + ESC E 1 bold/emphasized ON
    centerLine(headingTitle),
    ...(kotType === "modified" ? [centerLine(`On ${dateTimeStr}`)] : []),
    centerLine(dateTimeStr),
    centerLine(`KOT - ${payload.orderNumber}`),
    centerLine(orderType),
    centerLine(tableNoLine),
    "------------------------------------------",
    "Item                   Special Note   Qty.",
    "------------------------------------------",
    ...formatEscPosKotItems(payload.items),
    ...(payload.notes ? ["------------------------------------------", `CHEF NOTE: ${payload.notes.toUpperCase()}`] : []),
    "------------------------------------------",
    centerLine("Billing Counter Copy"),
    "\n\n\n\n\x1B\x45\x00",
    "\x1D\x56\x00", // GS V 0 full paper cut
  ].filter((l) => l !== "");
  return lines.join("\n");
}

function buildFinalBillEscPosText(payload: FinalBillPayload): string {
  const tableLabel = formatTableLabel(payload.tableNumber);
  const timeStr = formatTimestamp(payload.timestamp);
  const discount = Number(payload.discount) || 0;
  const tax = Number(payload.tax) || 0;
  const serviceCharge = Number(payload.serviceCharge) || 0;
  const lines = [
    "\x1B\x40",
    `        ${BRAND.upperName}`,
    "------------------------------------------",
    `BILL #${payload.invoiceNumber}`,
    `${tableLabel} | ${timeStr}`,
    "------------------------------------------",
    "ITEM             QTY   RATE      AMT",
    ...payload.items.map((item) => {
      const qty = Number(item.qty) || 0;
      const rate = Number(item.price) || 0;
      const amount = qty * rate;
      return `${item.name.slice(0, 14).padEnd(14)} ${formatPrintQty(qty).padStart(3)} ${rate.toFixed(2).padStart(7)} ${amount.toFixed(2).padStart(9)}`;
    }),
    "------------------------------------------",
    `SUBTOTAL:${`Rs.${payload.subtotal.toFixed(2)}`.padStart(29)}`,
    ...(discount > 0 ? [`DISCOUNT:${`-Rs.${discount.toFixed(2)}`.padStart(29)}`] : []),
    ...(tax > 0 ? [`GST/TAX:${`Rs.${tax.toFixed(2)}`.padStart(31)}`] : []),
    ...(serviceCharge > 0
      ? [`SERVICE CHARGE:${`Rs.${serviceCharge.toFixed(2)}`.padStart(24)}`]
      : []),
    "------------------------------------------",
    `GRAND TOTAL:${`Rs.${payload.grandTotal.toFixed(2)}`.padStart(26)}`,
    ...(payload.paymentMethod ? [payload.paymentMethod === "SPLIT" ? "PAID" : `PAYMENT: ${payload.paymentMethod}`] : []),
    "------------------------------------------",
    "       Thank you! Please visit again!",
    "\n\n\n\n",
    "\x1D\x56\x00",
  ];
  return lines.join("\n");
}

export function buildFinalBillHtml(payload: FinalBillPayload): string {
  const tableLabel = formatTableLabel(payload.tableNumber);
  const timeStr = formatTimestamp(payload.timestamp);
  const discount = Number(payload.discount) || 0;
  const tax = Number(payload.tax) || 0;
  const serviceCharge = Number(payload.serviceCharge) || 0;
  const rows = payload.items
    .map((item) => {
      const qty = Number(item.qty) || 0;
      const rate = Number(item.price) || 0;
      return `<tr><td>${escapeHtml(item.name)}</td><td>${escapeHtml(formatPrintQty(qty))}</td><td>₹${rate.toFixed(2)}</td><td>₹${(qty * rate).toFixed(2)}</td></tr>`;
    })
    .join("");

  return `<!DOCTYPE html><html><head><title>Customer Bill ${escapeHtml(payload.invoiceNumber)}</title><style>
    @page { margin:0; size:80mm auto } *{box-sizing:border-box} html,body{width:100%;max-width:100%;overflow-x:hidden;background:#fff} body{font-family:monospace;width:76mm;max-width:100%;margin:0 auto;padding:3mm 2.5mm;font-size:11px;color:#000;overflow:hidden}
    .center{text-align:center}.bold{font-weight:bold}.divider{border-top:1px dashed #000;margin:8px 0}
    table{width:100%;max-width:100%;table-layout:fixed;border-collapse:collapse;font-size:10px} th,td{padding:3px 0;overflow-wrap:anywhere} th:not(:first-child),td:not(:first-child){white-space:nowrap;text-align:right} th{border-top:1px dashed #000;border-bottom:1px dashed #000}
    .row{display:grid;grid-template-columns:minmax(0,1fr) auto;column-gap:2mm;width:100%;margin:3px 0}.row span:first-child{min-width:0;overflow-wrap:anywhere}.row span:last-child{text-align:right;white-space:nowrap}.total{font-size:14px;font-weight:bold}
  </style></head><body>
    <div class="center bold" style="font-size:18px">${escapeHtml(BRAND.upperName)}</div>
    <div class="divider"></div>
    <div class="center bold">CUSTOMER BILL</div>
    <div class="row"><span>Bill #${escapeHtml(payload.invoiceNumber)}</span><span>${escapeHtml(tableLabel)}</span></div>
    <div class="row"><span>Timestamp</span><span>${escapeHtml(timeStr)}</span></div><div class="divider"></div>
    <table><colgroup><col style="width:45%"><col style="width:12%"><col style="width:18%"><col style="width:25%"></colgroup><thead><tr><th style="text-align:left">Item</th><th>Qty</th><th>Rate</th><th>Amt</th></tr></thead><tbody>${rows}</tbody></table>
    <div class="divider"></div>
    <div class="row"><span>Subtotal</span><span>₹${payload.subtotal.toFixed(2)}</span></div>
    ${discount > 0 ? `<div class="row"><span>Discount</span><span>-₹${discount.toFixed(2)}</span></div>` : ""}
    ${tax > 0 ? `<div class="row"><span>GST / Tax</span><span>₹${tax.toFixed(2)}</span></div>` : ""}
    ${serviceCharge > 0 ? `<div class="row"><span>Service Charge</span><span>₹${serviceCharge.toFixed(2)}</span></div>` : ""}
    <div class="divider"></div><div class="row total"><span>GRAND TOTAL</span><span>₹${payload.grandTotal.toFixed(2)}</span></div>
    ${payload.paymentMethod ? `<div class="center bold">${escapeHtml(payload.paymentMethod === "SPLIT" ? "PAID" : payload.paymentMethod)}</div>` : ""}
    <div class="divider"></div><div class="center">Thank you! Please visit again!</div>
    <script>window.onload=function(){setTimeout(function(){window.print()},250)}</script>
  </body></html>`;
}

export function openBrowserPrintWindow(html: string): boolean {
  if (typeof window === "undefined") return false;
  const printWindow = window.open("", "_blank", "width=390,height=560");
  if (!printWindow) {
    return false;
  }
  printWindow.document.open();
  printWindow.document.write(html);
  printWindow.document.close();
  return true;
}

export function showManualReprintToast(
  message: string,
  kitchenHtml: string,
  billingHtml: string,
  options?: { showKitchen?: boolean; showBilling?: boolean }
) {
  const showKitchen = options?.showKitchen !== false;
  const showBilling = options?.showBilling !== false;

  toast.custom(
    (t) =>
      React.createElement(
        "div",
        {
          className:
            "max-w-md w-full bg-[#1E1B16] text-white border border-amber-500/40 shadow-2xl rounded-2xl p-4 pointer-events-auto flex flex-col gap-3",
        },
        React.createElement(
          "div",
          { className: "flex items-start justify-between gap-2" },
          React.createElement(
            "div",
            { className: "text-xs sm:text-sm font-bold text-amber-300 leading-snug" },
            message
          ),
          React.createElement(
            "button",
            {
              onClick: () => toast.dismiss(t.id),
              className: "text-gray-400 hover:text-white text-xs font-bold px-1.5 py-0.5",
            },
            "✕"
          )
        ),
        React.createElement(
          "div",
          { className: "flex flex-wrap gap-2" },
          showKitchen
            ? React.createElement(
                "button",
                {
                  onClick: () => {
                    const ok = openBrowserPrintWindow(kitchenHtml);
                    if (!ok) toast.error("Please allow browser popups to print Kitchen KOT");
                  },
                  className:
                    "flex-1 min-w-[140px] py-2 px-3 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold transition cursor-pointer",
                },
                "🖨️ Reprint Kitchen KOT"
              )
            : null,
          showBilling
            ? React.createElement(
                "button",
                {
                  onClick: () => {
                    const ok = openBrowserPrintWindow(billingHtml);
                    if (!ok) toast.error("Please allow browser popups to print Billing KOT");
                  },
                  className:
                    "flex-1 min-w-[140px] py-2 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition cursor-pointer",
                },
                "🧾 Reprint Billing KOT"
              )
            : null
        )
      ),
    { duration: 2000 }
  );
}

/** Dispatches one deduplicated KOT to the Kitchen Printer and optional Billing copy. */
export async function dispatchKitchenKotPrint(
  payload: KotPayload,
  type: "kot",
  orderId: string | number,
): Promise<{ kitchenOk: boolean; duplicate?: boolean }> {
  const settings = loadPrinterSettings();
  const kitchenHtml = buildKitchenKotHtml(payload);
  const billingHtml = buildBillingKotHtml(payload);
  const printId = String(orderId);
  const samePhysicalPrinter = settings.kitchenPrinter.trim().toLowerCase() === settings.billingPrinter.trim().toLowerCase();
  const billingCopyRequired = settings.printKotAtBillingCounter && !samePhysicalPrinter;

  if (!claimKotPrint(printId)) {
    return { kitchenOk: true, duplicate: true };
  }

  const previous = readKotPrintTracker()[printId];
  let kitchenOk = Boolean(previous?.kitchenPrinted);
  let billingOk = Boolean(previous?.billingPrinted) || !billingCopyRequired;
  let currentDestination: "kitchen" | "billing" = kitchenOk ? "billing" : "kitchen";

  try {
    if (settings.silentBridgeEnabled && billingCopyRequired && !kitchenOk && !billingOk) {
      const [kitchenRes, billingRes] = await Promise.allSettled([
        printViaQZTray(type, buildKitchenEscPosText(payload), "kitchen"),
        printViaQZTray(type, buildBillingEscPosText(payload), "billing"),
      ]);
      if (kitchenRes.status === "fulfilled") {
        markKotDestinationPrinted(printId, "kitchen");
        kitchenOk = true;
      } else {
        markKotPrintFailed(printId);
        console.error("KOT kitchen copy printing failed:", kitchenRes.reason);
        toast.error(
          `KOT Kitchen copy failed. Check printer "${settings.kitchenPrinter}": ${getErrorMessage(kitchenRes.reason)}`,
          { duration: 1000 },
        );
      }
      if (billingRes.status === "fulfilled") {
        markKotDestinationPrinted(printId, "billing");
        billingOk = true;
      } else {
        markKotPrintFailed(printId);
        console.error("KOT billing copy printing failed:", billingRes.reason);
        toast.error(
          `KOT Billing Counter copy failed. Check printer "${settings.billingPrinter}": ${getErrorMessage(billingRes.reason)}`,
          { duration: 1000 },
        );
      }
    } else {
      if (!kitchenOk) {
        currentDestination = "kitchen";
        if (settings.silentBridgeEnabled) {
          await printViaQZTray(type, buildKitchenEscPosText(payload), "kitchen");
        } else if (!openBrowserPrintWindow(kitchenHtml)) {
          throw new Error("Please allow popups to print Kitchen KOT");
        }
        markKotDestinationPrinted(printId, "kitchen");
        kitchenOk = true;
      }

      if (billingCopyRequired && !billingOk) {
        currentDestination = "billing";
        if (settings.silentBridgeEnabled) {
          await printViaQZTray(type, buildBillingEscPosText(payload), "billing");
        } else if (!openBrowserPrintWindow(billingHtml)) {
          throw new Error("Please allow popups to print Billing Counter KOT");
        }
        markKotDestinationPrinted(printId, "billing");
        billingOk = true;
      } else if (!billingOk) {
        // Same physical printer or the optional counter copy is disabled.
        markKotDestinationPrinted(printId, "billing");
        billingOk = true;
      }
    }

    if (kitchenOk && billingOk) {
      completeKotPrint(printId);
      const targets = billingCopyRequired
        ? `${settings.kitchenPrinter} and ${settings.billingPrinter}`
        : settings.kitchenPrinter;
      toast.success(`KOT copies sent via ${settings.silentBridgeEnabled ? "QZ Tray" : "browser printing"} to ${targets}`, {
        icon: "🖨️",
        duration: 1000,
      });
    }
    return { kitchenOk };
  } catch (err) {
    markKotPrintFailed(printId);
    console.error(`KOT ${currentDestination} copy printing failed:`, err);
    const printerName = currentDestination === "kitchen" ? settings.kitchenPrinter : settings.billingPrinter;
    toast.error(
      `KOT ${currentDestination === "kitchen" ? "Kitchen" : "Billing Counter"} copy failed. Check printer "${printerName}": ${getErrorMessage(err)}`,
      { duration: 1000 },
    );
    return { kitchenOk: currentDestination === "billing" && kitchenOk };
  }
}

export async function printFinalCustomerBill(
  type: "bill",
  invoiceHtml: string,
): Promise<"printed" | "manual" | "failed"> {
  const settings = loadPrinterSettings();
  if (!settings.silentBridgeEnabled) return "manual";

  try {
    // Print the same invoice HTML used by browser mode so UPI QR, invoice details,
    // headers, and discount calculations stay intact on the dedicated bill printer.
    await printViaQZTray(type, { type: "html", format: "plain", data: invoiceHtml });
    toast.success(`Final bill sent via QZ Tray to ${settings.billingPrinter}`, {
      icon: "🧾",
      duration: 1000,
    });
    return "printed";
  } catch (err) {
    console.error("Final customer bill printing failed:", err);
    toast.error(
      `Bill was not sent to another printer. Check Billing Printer "${settings.billingPrinter}": ${getErrorMessage(err)}`,
      { duration: 1000 },
    );
    return "failed";
  }
}

export async function sendTestPrint(
  target: "KITCHEN" | "BILLING",
  settingsOverride?: PrinterSettings
): Promise<boolean> {
  const settings = settingsOverride ? savePrinterSettings(settingsOverride) : loadPrinterSettings();
  const samplePayload: KotPayload = {
    orderNumber: "TEST-01",
    tableNumber: "1",
    captain: "Setup Test",
    notes: "Test Print — Check 80mm Alignment",
    timestamp: new Date().toISOString(),
    items: [
      { name: "Classic Paneer Tikka", qty: 1, price: 250 },
      { name: "Butter Naan", qty: 2, price: 70 },
    ],
  };

  const kitchenHtml = buildKitchenKotHtml(samplePayload);
  const printer = target === "KITCHEN" ? settings.kitchenPrinter : settings.billingPrinter;

  if (settings.silentBridgeEnabled) {
    try {
      const rawText =
        target === "KITCHEN"
          ? buildKitchenEscPosText(samplePayload)
          : buildFinalBillEscPosText({
              invoiceNumber: "TEST-BILL-01",
              tableNumber: "1",
              timestamp: samplePayload.timestamp || new Date().toISOString(),
              items: samplePayload.items,
              subtotal: 390,
              tax: 19.5,
              grandTotal: 409.5,
              paymentMethod: "CASH",
            });
      await printViaQZTray(target === "KITCHEN" ? "kot" : "bill", rawText);
      toast.success(`Test print sent via QZ Tray to ${printer}`, { icon: "✅" });
      return true;
    } catch (err) {
      console.error("QZ Tray test print failed:", err);
      const errorMessage = getErrorMessage(err);
      toast.error(`QZ Tray test print failed: ${errorMessage}`);
      if (target === "KITCHEN") {
        showManualReprintToast(
          `QZ Tray failed for ${printer}: ${errorMessage}. Test with browser print:`,
          kitchenHtml,
          "",
          { showKitchen: true, showBilling: false }
        );
        return false;
      }
    }
  }

  const html =
    target === "KITCHEN"
      ? kitchenHtml
      : buildFinalBillHtml({
          invoiceNumber: "TEST-BILL-01",
          tableNumber: "1",
          timestamp: samplePayload.timestamp || new Date().toISOString(),
          items: samplePayload.items,
          subtotal: 390,
          tax: 19.5,
          grandTotal: 409.5,
          paymentMethod: "CASH",
        });
  const ok = openBrowserPrintWindow(html);
  if (!ok) toast.error("Please allow popups to preview Test Print");
  return ok;
}
