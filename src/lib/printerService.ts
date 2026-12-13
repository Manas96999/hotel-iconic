import { BRAND } from "@/lib/brand";
import toast from "react-hot-toast";
import React from "react";

export interface PrinterSettings {
  kitchenPrinter: string;
  billingPrinter: string;
  silentBridgeEnabled: boolean;
}

export type PrintType = "kot" | "bill";
type QzPrintData =
  | string
  | { type: "html"; format: "plain"; data: string };

export const DEFAULT_PRINTER_SETTINGS: PrinterSettings = {
  kitchenPrinter: "Kitchen_Printer",
  billingPrinter: "Billing_Printer",
  silentBridgeEnabled: false,
};

const STORAGE_KEY = "wb_printer_settings";
const PRINTED_KOT_STORAGE_KEY = "wb_printed_kot_keys";
const MAX_TRACKED_KOTS = 150;
const printedKotMemory = new Set<string>();
let qzSecurityConfigured = false;

function buildOrderPrintKeys(
  orderId?: string | number | null,
  orderNumber?: string | number | null,
): string[] {
  const keys: string[] = [];
  if (orderId !== undefined && orderId !== null && String(orderId).trim()) {
    keys.push(`id:${String(orderId).trim()}`);
  }
  if (orderNumber !== undefined && orderNumber !== null && String(orderNumber).trim()) {
    keys.push(`num:${String(orderNumber).trim()}`);
  }
  return keys;
}

/**
 * Claims an order for automatic KOT printing once per browser (shared across /pos and /kitchen tabs).
 * Returns false if this order was already claimed so duplicate slips are never printed.
 */
export function claimKotPrint(
  orderId?: string | number | null,
  orderNumber?: string | number | null,
): boolean {
  const keys = buildOrderPrintKeys(orderId, orderNumber);
  if (keys.length === 0) return true;

  let stored: string[] = [];
  if (typeof window !== "undefined") {
    try {
      const raw = localStorage.getItem(PRINTED_KOT_STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      if (Array.isArray(parsed)) stored = parsed.map((k) => String(k));
    } catch {}
  }

  if (keys.some((k) => printedKotMemory.has(k) || stored.includes(k))) {
    return false;
  }

  for (const k of keys) printedKotMemory.add(k);
  if (typeof window !== "undefined") {
    try {
      const next = [...stored, ...keys].slice(-MAX_TRACKED_KOTS);
      localStorage.setItem(PRINTED_KOT_STORAGE_KEY, JSON.stringify(next));
    } catch {}
  }
  return true;
}

/**
 * Extracts food items and kitchen notes from an order row for KOT printing (no prices).
 */
export function buildKotPayloadFromOrder(order: any, returnPath: string): KotPayload {
  let items: any[] = [];
  try {
    items = typeof order?.items === "string" ? JSON.parse(order.items) : order?.items;
  } catch {}
  if (!Array.isArray(items)) items = [];

  const notes = items.find((i: any) => i?.id === "NOTE")?.name || "";
  const foodItems = items
    .filter(
      (i: any) =>
        i &&
        i.id !== "NOTE" &&
        i.id !== "SETTLEMENT_INFO" &&
        i.id !== "PAYMENT_METHOD" &&
        i.id !== "CUSTOMER_INFO",
    )
    .map((i: any) => ({
      name: String(i.name || "Dish"),
      qty: Number(i.qty || 1),
      price: Number(i.price || 0),
    }));

  return {
    orderNumber: order?.order_number || order?.id || "",
    tableNumber: String(order?.table_number || ""),
    items: foodItems,
    notes,
    timestamp: order?.created_at,
    returnPath,
  };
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

export async function printViaQZTray(
  type: PrintType,
  printData: QzPrintData,
  targetPrinterName?: string,
  printerLabel?: string,
): Promise<void> {
  const settings = loadPrinterSettings();
  const resolvedPrinterName =
    (targetPrinterName && targetPrinterName.trim()) ||
    (type === "kot" ? settings.kitchenPrinter : settings.billingPrinter);
  const resolvedLabel = printerLabel || (type === "kot" ? "Kitchen" : "Billing");

  try {
    const qz = await getQzTray();
    if (!qz.websocket.isActive()) {
      await qz.websocket.connect();
    }

    // Resolve from the complete printer list and require an exact match. Never let a
    // missing target silently resolve to the wrong physical printer.
    const availablePrinters = await qz.printers.find();
    const printerList = Array.isArray(availablePrinters)
      ? availablePrinters.map((printer: unknown) => String(printer))
      : availablePrinters
        ? [String(availablePrinters)]
        : [];
    const foundPrinter = printerList.find(
      (printer: string) => printer.trim().toLowerCase() === resolvedPrinterName.trim().toLowerCase(),
    );
    if (!foundPrinter) {
      throw new Error(
        `Configured ${resolvedLabel} printer "${resolvedPrinterName}" was not found. Print cancelled to prevent routing to another printer.`,
      );
    }

    const config = qz.configs.create(foundPrinter);
    console.info(
      `[PRINT ROUTING] type=${type === "kot" ? "KOT" : "BILL"} -> ${foundPrinter}`,
    );
    await qz.print(config, [printData]);
  } catch (err) {
    console.error("QZ Tray printing failed:", err);
    throw err;
  }
}

export interface KotLineItem {
  name: string;
  qty: number;
  price: number;
}

export interface KotPayload {
  orderNumber: string | number;
  tableNumber: string;
  items: KotLineItem[];
  notes?: string;
  captain?: string;
  timestamp?: string;
  returnPath?: string;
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
  const timeStr = formatTimestamp(payload.timestamp);
  const returnPath = payload.returnPath || "/pos";

  const rows = payload.items
    .map(
      (item) => `
      <div style="display:flex; justify-content:space-between; align-items:flex-start; font-size:15px; font-weight:800; padding:6px 0; border-bottom:1px dashed #999;">
        <span style="flex:1; padding-right:8px;">${escapeHtml(item.name)}</span>
        <span style="font-size:16px; white-space:nowrap;">x${escapeHtml(item.qty)}</span>
      </div>`
    )
    .join("");

  return `<!DOCTYPE html>
<html>
  <head>
    <title>KITCHEN KOT #${escapeHtml(payload.orderNumber)} - ${escapeHtml(tableLabel)}</title>
    <style>
      @page { margin: 0; size: 80mm auto; }
      @media print { .no-print { display: none !important; } }
      body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, monospace; width: 72mm; margin: 0 auto; padding: 10px; font-size: 13px; color: #000; }
      .center { text-align: center; }
      .bold { font-weight: bold; }
      .divider { border-bottom: 2px dashed #000; margin: 8px 0; }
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
    <div class="center bold" style="font-size:18px; letter-spacing: 1px;">*** KITCHEN KOT ***</div>
    <div class="center bold" style="font-size:13px; margin-top:2px;">${escapeHtml(BRAND.upperName)}</div>
    <div class="divider"></div>
    <div style="display:flex; justify-content:space-between; font-weight:900; font-size:16px;">
      <span>${escapeHtml(tableLabel)}</span>
      <span>KOT #${escapeHtml(payload.orderNumber)}</span>
    </div>
    <div style="display:flex; justify-content:space-between; font-size:11px; margin-top:4px; color:#333;">
      <span>Time: ${escapeHtml(timeStr)}</span>
      <span>${payload.captain ? `Captain: ${escapeHtml(payload.captain)}` : "Station: KITCHEN"}</span>
    </div>
    <div class="divider"></div>
    <div style="margin: 6px 0;">${rows}</div>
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
    <div class="center" style="font-size:11px; font-weight:bold;">Kitchen Dispatch • No Prices</div>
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
 * Table number, Timestamp, Items, Quantities, Unit prices, and Subtotal.
 */
export function buildBillingKotHtml(payload: KotPayload): string {
  const tableLabel = formatTableLabel(payload.tableNumber);
  const timeStr = formatTimestamp(payload.timestamp);
  const subtotal = computeKotSubtotal(payload.items);
  const returnPath = payload.returnPath || "/pos";

  const rows = payload.items
    .map((item) => {
      const unitPrice = Number(item.price) || 0;
      const qty = Number(item.qty) || 0;
      const lineTotal = unitPrice * qty;
      return `
      <div style="display:flex; justify-content:space-between; align-items:flex-start; font-size:12px; padding:5px 0; border-bottom:1px dashed #ccc;">
        <div style="flex:1; padding-right:6px;">
          <div style="font-weight:700;">${escapeHtml(qty)} x ${escapeHtml(item.name)}</div>
          <div style="font-size:10px; color:#555;">@ ₹${unitPrice.toFixed(0)}</div>
        </div>
        <span style="font-weight:800; white-space:nowrap;">₹${lineTotal.toFixed(0)}</span>
      </div>`;
    })
    .join("");

  return `<!DOCTYPE html>
<html>
  <head>
    <title>BILLING KOT #${escapeHtml(payload.orderNumber)} - ${escapeHtml(tableLabel)}</title>
    <style>
      @page { margin: 0; size: 80mm auto; }
      @media print { .no-print { display: none !important; } }
      body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, monospace; width: 72mm; margin: 0 auto; padding: 10px; font-size: 12px; color: #000; }
      .center { text-align: center; }
      .bold { font-weight: bold; }
      .divider { border-bottom: 2px dashed #000; margin: 8px 0; }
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
    <div class="center bold" style="font-size:17px; letter-spacing: 0.5px;">*** COUNTER KOT COPY ***</div>
    <div class="center bold" style="font-size:13px; margin-top:2px;">${escapeHtml(BRAND.upperName)}</div>
    <div class="divider"></div>
    <div style="display:flex; justify-content:space-between; font-weight:900; font-size:15px;">
      <span>${escapeHtml(tableLabel)}</span>
      <span>KOT #${escapeHtml(payload.orderNumber)}</span>
    </div>
    <div style="display:flex; justify-content:space-between; font-size:11px; margin-top:4px; color:#333;">
      <span>Time: ${escapeHtml(timeStr)}</span>
      <span>${payload.captain ? `Captain: ${escapeHtml(payload.captain)}` : "Station: BILLING"}</span>
    </div>
    <div class="divider"></div>
    <div style="display:flex; justify-content:space-between; font-size:10px; font-weight:bold; text-transform:uppercase; color:#444; padding-bottom:3px; border-bottom:1px solid #000;">
      <span>Item / Rate</span>
      <span>Amount</span>
    </div>
    <div style="margin: 4px 0;">${rows}</div>
    <div class="divider"></div>
    <div style="display:flex; justify-content:space-between; font-weight:900; font-size:15px; padding:4px 0;">
      <span>SUBTOTAL</span>
      <span>₹${subtotal.toFixed(0)}</span>
    </div>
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

/**
 * 80mm ESC/POS raw text payload for Kitchen Printer (NO prices, includes paper cut \x1D\x56\x00)
 */
export function buildKitchenEscPosText(payload: KotPayload): string {
  const tableLabel = formatTableLabel(payload.tableNumber);
  const timeStr = formatTimestamp(payload.timestamp);
  const lines = [
    "\x1B\x40", // ESC @ initialize printer
    "       *** KITCHEN KOT ***",
    `       ${BRAND.upperName}`,
    "------------------------------------------",
    `${tableLabel.padEnd(22)} KOT #${payload.orderNumber}`,
    `Time: ${timeStr}`,
    payload.captain ? `Captain: ${payload.captain}` : "",
    "------------------------------------------",
    ...payload.items.map((i) => `${i.qty}x ${i.name}`),
    ...(payload.notes
      ? ["------------------------------------------", `CHEF NOTE: ${payload.notes.toUpperCase()}`]
      : []),
    "------------------------------------------",
    "       Kitchen Dispatch - No Prices",
    "\n\n\n\n",
    "\x1D\x56\x00", // GS V 0 full paper cut
  ].filter((l) => l !== "");
  return lines.join("\n");
}

/**
 * 80mm ESC/POS raw text payload for Billing Counter Printer (includes unit prices & subtotal + paper cut \x1D\x56\x00)
 */
export function buildBillingEscPosText(payload: KotPayload): string {
  const tableLabel = formatTableLabel(payload.tableNumber);
  const timeStr = formatTimestamp(payload.timestamp);
  const subtotal = computeKotSubtotal(payload.items);
  const lines = [
    "\x1B\x40", // ESC @ initialize printer
    "     *** COUNTER KOT COPY ***",
    `        ${BRAND.upperName}`,
    "------------------------------------------",
    `${tableLabel.padEnd(22)} KOT #${payload.orderNumber}`,
    `Time: ${timeStr}`,
    payload.captain ? `Captain: ${payload.captain}` : "",
    "------------------------------------------",
    ...payload.items.map((i) => {
      const unitPrice = Number(i.price) || 0;
      const qty = Number(i.qty) || 0;
      const total = unitPrice * qty;
      return `${qty}x ${i.name} @ Rs.${unitPrice} = Rs.${total}`;
    }),
    "------------------------------------------",
    `SUBTOTAL:                         Rs.${subtotal}`,
    ...(payload.notes ? [`Note: ${payload.notes}`] : []),
    "------------------------------------------",
    "     Billing Counter Provisional Copy",
    "\n\n\n\n",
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
    "ITEM                 QTY  RATE     AMOUNT",
    ...payload.items.map((item) => {
      const qty = Number(item.qty) || 0;
      const rate = Number(item.price) || 0;
      const amount = qty * rate;
      return `${item.name.slice(0, 20).padEnd(20)} ${String(qty).padStart(3)} ${rate.toFixed(2).padStart(8)} ${amount.toFixed(2).padStart(9)}`;
    }),
    "------------------------------------------",
    `SUBTOTAL:                         Rs.${payload.subtotal.toFixed(2)}`,
    ...(discount > 0 ? [`DISCOUNT:                         -Rs.${discount.toFixed(2)}`] : []),
    ...(tax > 0 ? [`GST/TAX:                           Rs.${tax.toFixed(2)}`] : []),
    ...(serviceCharge > 0
      ? [`SERVICE CHARGE:                   Rs.${serviceCharge.toFixed(2)}`]
      : []),
    "------------------------------------------",
    `GRAND TOTAL:                      Rs.${payload.grandTotal.toFixed(2)}`,
    ...(payload.paymentMethod ? [`PAYMENT: ${payload.paymentMethod}`] : []),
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
      return `<tr><td>${escapeHtml(item.name)}</td><td>${qty}</td><td>₹${rate.toFixed(2)}</td><td>₹${(qty * rate).toFixed(2)}</td></tr>`;
    })
    .join("");

  return `<!DOCTYPE html><html><head><title>Customer Bill ${escapeHtml(payload.invoiceNumber)}</title><style>
    @page { margin:0; size:80mm auto } body{font-family:monospace;width:72mm;margin:0 auto;padding:10px;font-size:12px;color:#000}
    .center{text-align:center}.bold{font-weight:bold}.divider{border-top:1px dashed #000;margin:8px 0}
    table{width:100%;border-collapse:collapse} th,td{padding:3px 0} th{border-top:1px dashed #000;border-bottom:1px dashed #000}
    .row{display:flex;justify-content:space-between;margin:3px 0}.total{font-size:16px;font-weight:bold}
  </style></head><body>
    <div class="center bold" style="font-size:18px">${escapeHtml(BRAND.upperName)}</div>
    <div class="divider"></div>
    <div class="center bold">CUSTOMER BILL</div>
    <div class="row"><span>Bill #${escapeHtml(payload.invoiceNumber)}</span><span>${escapeHtml(tableLabel)}</span></div>
    <div class="row"><span>Timestamp</span><span>${escapeHtml(timeStr)}</span></div><div class="divider"></div>
    <table><thead><tr><th>Item</th><th>Qty</th><th>Rate</th><th>Amount</th></tr></thead><tbody>${rows}</tbody></table>
    <div class="divider"></div>
    <div class="row"><span>Subtotal</span><span>₹${payload.subtotal.toFixed(2)}</span></div>
    ${discount > 0 ? `<div class="row"><span>Discount</span><span>-₹${discount.toFixed(2)}</span></div>` : ""}
    ${tax > 0 ? `<div class="row"><span>GST / Tax</span><span>₹${tax.toFixed(2)}</span></div>` : ""}
    ${serviceCharge > 0 ? `<div class="row"><span>Service Charge</span><span>₹${serviceCharge.toFixed(2)}</span></div>` : ""}
    <div class="divider"></div><div class="row total"><span>GRAND TOTAL</span><span>₹${payload.grandTotal.toFixed(2)}</span></div>
    ${payload.paymentMethod ? `<div class="center bold">${escapeHtml(payload.paymentMethod)}</div>` : ""}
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
    { duration: 9000 }
  );
}

/**
 * Dispatches an item-and-quantity KOT (no prices / no billing KOT) to both the configured
 * Kitchen Printer and the POS / Billing Counter Printer (deduplicated when both share one name).
 */
export async function dispatchKitchenKotPrint(
  payload: KotPayload,
  type: "kot" = "kot",
): Promise<{ kitchenOk: boolean; posOk?: boolean }> {
  const settings = loadPrinterSettings();
  const kitchenHtml = buildKitchenKotHtml(payload);

  if (settings.silentBridgeEnabled) {
    const escPosText = buildKitchenEscPosText(payload);
    const targets: Array<{ name: string; label: string; kind: "kitchen" | "pos" }> = [];
    const kitchenName = settings.kitchenPrinter.trim();
    const posName = settings.billingPrinter.trim();

    if (kitchenName) {
      targets.push({ name: kitchenName, label: "Kitchen Printer", kind: "kitchen" });
    }
    if (posName && posName.toLowerCase() !== kitchenName.toLowerCase()) {
      targets.push({ name: posName, label: "POS Printer", kind: "pos" });
    }

    const succeeded: string[] = [];
    let kitchenOk = false;
    let posOk = posName.toLowerCase() === kitchenName.toLowerCase();

    for (const target of targets) {
      try {
        await printViaQZTray(type, escPosText, target.name, target.label);
        succeeded.push(target.name);
        if (target.kind === "kitchen") kitchenOk = true;
        else posOk = true;
      } catch (err) {
        console.error(`${target.label} KOT printing failed:`, err);
        const errorMessage = getErrorMessage(err);
        toast.error(
          `KOT failed on ${target.label} "${target.name}": ${errorMessage}`,
          { duration: 6000 },
        );
      }
    }

    if (succeeded.length > 0) {
      toast.success(`KOT sent via QZ Tray to ${succeeded.join(" & ")}`, {
        icon: "🖨️",
        duration: 2500,
      });
    }

    return { kitchenOk: kitchenOk || posOk, posOk };
  }

  const kitchenOk = openBrowserPrintWindow(kitchenHtml);
  if (!kitchenOk) {
    toast.error("Please allow popups to print Kitchen KOT");
  }

  return { kitchenOk };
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
      duration: 2500,
    });
    return "printed";
  } catch (err) {
    console.error("Final customer bill printing failed:", err);
    toast.error(
      `Bill was not sent to another printer. Check Billing Printer "${settings.billingPrinter}": ${getErrorMessage(err)}`,
      { duration: 6000 },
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
