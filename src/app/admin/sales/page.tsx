"use client";

import { BRAND } from "@/lib/brand";
import React, { useEffect, useMemo, useState } from "react";
import { ResponsiveContainer, AreaChart, Area, XAxis, YAxis, Tooltip, CartesianGrid } from "recharts";
import { Download, Calendar, Search, Filter, Moon, Receipt, Printer, AlertTriangle, CheckCircle2, ShieldAlert, FileText, ChevronRight, Calculator, X, RefreshCw } from "lucide-react";
import toast from "react-hot-toast";
import { useBilling } from "@/lib/useBilling";
import { DEFAULT_TABLE_SECTIONS, formatPosTableLabel, getSectionNameForTable, TableSection } from "@/lib/tableConfig";
import { businessDate } from "@/lib/businessDay";
import { consolidateOrders, ConsolidatedBill } from "@/lib/orderConsolidation";
import { printFinalCustomerBill } from "@/lib/printerService";
import jsPDF from "jspdf";

function escapeHtml(str: unknown): string {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatBillDateTime(ts: string): string {
  const now = new Date(ts);
  if (Number.isNaN(now.getTime())) return "";
  const day = String(now.getDate()).padStart(2, "0");
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const year = String(now.getFullYear()).slice(-2);
  let hours = now.getHours();
  const minutes = String(now.getMinutes()).padStart(2, "0");
  const ampm = hours >= 12 ? "PM" : "AM";
  hours = hours % 12 || 12;
  return `${day}/${month}/${year} ${String(hours).padStart(2, "0")}:${minutes} ${ampm}`;
}

function getBillTaxSummary(bill: ConsolidatedBill) {
  const subTot = Math.round((Number(bill.subtotal) || 0) * 100) / 100;
  const discAmt = Math.round((Number(bill.discount) || 0) * 100) / 100;
  const gstAmt = Math.round((Number(bill.gst) || 0) * 100) / 100;
  const scAmt = Math.round((Number(bill.service_charge) || 0) * 100) / 100;
  const gTotal = Math.round((Number(bill.grand_total) || 0) * 100) / 100;
  const netFood = Math.max(0, subTot - discAmt);
  const acAmt = Number(bill.ac_charge) > 0
    ? Math.round(Number(bill.ac_charge) * 100) / 100
    : Math.max(0, Math.round(gTotal - netFood - gstAmt - scAmt));
  const cgst = ((netFood + acAmt) * 0.025).toFixed(2);
  const sgst = ((netFood + acAmt) * 0.025).toFixed(2);
  const exactTax = Number(cgst) + Number(sgst);
  const exactSum = netFood + acAmt + exactTax + scAmt;
  const roundOff = (gTotal - exactSum).toFixed(2);
  const payMethod = bill.payment_method && bill.payment_method !== "UNKNOWN" ? bill.payment_method : "";
  const paidLabel = payMethod === "SPLIT" ? "PAID" : payMethod ? `PAID • ${payMethod}` : "";
  return { subTot, discAmt, gstAmt, scAmt, gTotal, acAmt, cgst, sgst, roundOff, payMethod, paidLabel };
}

function toLocalDateString(d: Date): string {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export default function SalesReport() {
  const [orders, setOrders] = useState<ConsolidatedBill[]>([]);
  const [loading, setLoading] = useState(true);
  const [sections, setSections] = useState<TableSection[]>(DEFAULT_TABLE_SECTIONS);
  const formatTable = (t: string) =>
    t.match(/^(Swiggy|Zomato|Takeaway)/i) ? t : formatPosTableLabel(t, getSectionNameForTable(t, sections));

  // Sub-tabs: 'orders' | 'items' | 'zreports'
  const [salesTab, setSalesTab] = useState<'orders' | 'items' | 'zreports'>('orders');
  const [itemSearch, setItemSearch] = useState("");
  const [zReports, setZReports] = useState<any[]>([]);
  const [zReportsLoading, setZReportsLoading] = useState(false);
  const [selectedZReportModal, setSelectedZReportModal] = useState<any>(null);
  const [collectionOpen, setCollectionOpen] = useState(false);
  const [collectionLoading, setCollectionLoading] = useState(false);
  const [collectionSaving, setCollectionSaving] = useState(false);
  const [collectionData, setCollectionData] = useState<any>(null);
  const [manualEntryMode, setManualEntryMode] = useState(false);
  const [previousDayBalance, setPreviousDayBalance] = useState(0);
  const [cashExpense, setCashExpense] = useState(0);
  const [cashWithdrawal, setCashWithdrawal] = useState(0);
  const [cashTopUp, setCashTopUp] = useState(0);
  const [cashSalesReturn, setCashSalesReturn] = useState(0);
  const [physicalCash, setPhysicalCash] = useState(0);
  const [finalCardTotal, setFinalCardTotal] = useState(0);
  const [collectionNotes, setCollectionNotes] = useState("");
  const [manualGrossSales, setManualGrossSales] = useState(0);
  const [manualNetSales, setManualNetSales] = useState(0);
  const [manualTax, setManualTax] = useState(0);
  const [manualServiceCharge, setManualServiceCharge] = useState(0);
  const [manualTotalBills, setManualTotalBills] = useState(0);
  const [manualCashSales, setManualCashSales] = useState(0);
  const [manualUpiCard, setManualUpiCard] = useState(0);
  const [manualOtherTender, setManualOtherTender] = useState(0);

  // Date filters
  const [filterMode, setFilterMode] = useState<'single' | 'range' | 'month'>('month');
  const [selectedMonth, setSelectedMonth] = useState(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  });
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  
  // Stats
  const [totalRevenue, setTotalRevenue] = useState(0);
  const [totalNetSales, setTotalNetSales] = useState(0);
  const [totalGst, setTotalGst] = useState(0);
  const [totalServiceCharge, setTotalServiceCharge] = useState(0);
  const [totalTaxAndCharges, setTotalTaxAndCharges] = useState(0);
  const [totalCash, setTotalCash] = useState(0);
  const [totalUpi, setTotalUpi] = useState(0);
  const [totalOther, setTotalOther] = useState(0);
  const [totalOrders, setTotalOrders] = useState(0);
  const billing = useBilling();
  const dayStartHour = billing.dayStartHour;

  useEffect(() => {
    // Default to current month using local date representation
    const now = new Date();
    const firstDay = new Date(now.getFullYear(), now.getMonth(), 1);
    const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0);
    
    setStartDate(toLocalDateString(firstDay));
    setEndDate(toLocalDateString(lastDay));
  }, []);

  useEffect(() => {
    if (salesTab === 'zreports') {
      fetchZReports();
    }
  }, [salesTab]);

  const fetchZReports = async () => {
    setZReportsLoading(true);
    try {
      const res = await fetch('/api/admin/day-close');
      const data = await res.json();
      if (data.success && Array.isArray(data.allReports)) {
        setZReports(data.allReports);
      }
    } catch {
      toast.error("Failed to load Z-Reports");
    } finally {
      setZReportsLoading(false);
    }
  };

  const openDailyCollection = async () => {
    window.location.href = '/admin/daily-collection';
  };

  const formatBusinessWindow = () => {
    const window = collectionData?.businessWindow;
    if (!window?.start || !window?.end) return "";
    const start = new Date(window.start);
    const end = new Date(window.end);
    const format = (date: Date) => date.toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    });
    return `${format(start)} → ${format(end)}`;
  };

  const saveDailyCollection = async () => {
    if (!collectionData?.liveStats) return;
    const stats = collectionData.liveStats;
    setCollectionSaving(true);
    try {
      const res = await fetch('/api/admin/day-close', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          date: collectionData.date,
          closed_by: 'Admin Sales',
          opening_float: previousDayBalance,
          previous_day_balance: previousDayBalance,
          cash_expense: cashExpense,
          cash_withdrawal: cashWithdrawal,
          cash_top_up: cashTopUp,
          cash_sales_return: cashSalesReturn,
          system_cash: manualCashSales,
          system_upi: manualUpiCard,
          system_other: manualOtherTender,
          gross_sales: manualGrossSales,
          net_sales: manualNetSales,
          total_tax: manualTax,
          service_charge: manualServiceCharge,
          total_bills: manualTotalBills,
          cash_drops: cashExpense,
          final_card_total: finalCardTotal,
          physical_cash: physicalCash,
          order_summary: stats.orderSummary
            ? { ...stats.orderSummary, success: { count: manualTotalBills, amount: manualGrossSales } }
            : {
                success: { count: manualTotalBills, amount: manualGrossSales },
                cancelled: { count: 0, amount: 0 },
                complimentary: { count: 0, amount: 0 },
                sales_return: { count: 0, amount: 0 },
                online: { count: 0, amount: 0 },
                advance_invoice: { count: 0, amount: 0 },
                advance_memo: { count: 0, amount: 0 },
              },
          payment_details: {
            cash: manualCashSales,
            upi: manualUpiCard,
            card: finalCardTotal,
            other: manualOtherTender,
          },
          denominations: {
            '500': 0, '200': 0, '100': 0, '50': 0, '20': 0, '10': 0, 'coins': 0,
          },
          notes: collectionNotes,
          manual_entry: manualEntryMode,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.message || 'Could not save daily collection');
      toast.success('Daily collection saved');
      setCollectionData((prev: any) => ({ ...prev, closedReport: data.report }));
      fetchZReports();
    } catch (error: any) {
      toast.error(error.message || 'Could not save daily collection');
    } finally {
      setCollectionSaving(false);
    }
  };

  const printZReport = (report: any) => {
    const printWindow = window.open('', '', 'width=420,height=750');
    if (!printWindow) return toast.error('Please allow popups to print Z-Report');

    const now = new Date(report.closed_at || Date.now());
    const day = String(now.getDate()).padStart(2, '0');
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const year = String(now.getFullYear()).slice(-2);
    let hours = now.getHours();
    const minutes = String(now.getMinutes()).padStart(2, '0');
    const ampm = hours >= 12 ? 'PM' : 'AM';
    hours = hours % 12 || 12;
    const formattedDate = `${day}/${month}/${year} ${String(hours).padStart(2, '0')}:${minutes} ${ampm}`;

    const statusText = report.variance === 0 
      ? 'BALANCED (EXACT MATCH)' 
      : report.variance > 0 
      ? `OVERAGE (+₹${report.variance})` 
      : `SHORTAGE (-₹${Math.abs(report.variance)})`;

    printWindow.document.write(`
      <!DOCTYPE html>
      <html>
      <head>
        <title>Z-Report - ${report.date}</title>
        <style>
          @page { size: 80mm auto; margin: 3mm; }
          body { font-family: 'Courier New', monospace; width: 74mm; margin: 0 auto; color: #000; font-size: 11px; line-height: 1.35; }
          .text-center { text-align: center; }
          .bold { font-weight: bold; }
          .divider { border-top: 1px dashed #000; margin: 5px 0; }
          .double-divider { border-top: 2px solid #000; margin: 6px 0; }
          .flex-between { display: flex; justify-content: space-between; }
          .title { font-size: 14px; font-weight: bold; }
          .badge { display: inline-block; border: 1.5px solid #000; padding: 2px 6px; font-size: 11px; font-weight: bold; margin: 4px 0; }
        </style>
      </head>
      <body>
        <div class="text-center">
          <div class="title">${BRAND.upperName}</div>
          <div style="font-weight: bold; color: #15803d; font-size: 10px;">${BRAND.tagline.toUpperCase()}</div>
          <div>${BRAND.fullAddress}</div>
          ${(BRAND.gstin || BRAND.fssai) ? `<div>${[BRAND.gstin ? `GSTIN: ${BRAND.gstin}` : '', BRAND.fssai ? `FSSAI: ${BRAND.fssai}` : ''].filter(Boolean).join(' • ')}</div>` : ''}
          <div class="divider"></div>
          <div class="badge">END-OF-DAY Z-REPORT</div>
          <div style="font-size: 9.5px;">CASH DRAWER RECONCILIATION</div>
        </div>
        <div class="divider"></div>
        <div class="flex-between"><span>Report ID:</span><span class="bold">${report.id}</span></div>
        <div class="flex-between"><span>Shift Date:</span><span class="bold">${report.date}</span></div>
        <div class="flex-between"><span>Closed At:</span><span>${formattedDate}</span></div>
        <div class="flex-between"><span>Closed By:</span><span class="bold">${report.closed_by || 'Cashier Counter'}</span></div>
        <div class="double-divider"></div>
        <div class="bold text-center">--- SALES AUDIT SUMMARY ---</div>
        <div class="flex-between"><span>Total Invoices Settled:</span><span class="bold">${report.total_bills}</span></div>
        <div class="flex-between"><span>Net Food Sales:</span><span>₹${report.net_sales}</span></div>
        <div class="flex-between"><span>Total GST (5%):</span><span>₹${report.total_tax}</span></div>
        <div class="flex-between"><span>Service Charge:</span><span>₹${report.service_charge || 0}</span></div>
        <div class="divider"></div>
        <div class="flex-between bold" style="font-size: 12px;"><span>GROSS REVENUE:</span><span>₹${report.gross_sales}</span></div>
        <div class="double-divider"></div>
        <div class="bold text-center">--- PAYMENT TENDERS ---</div>
        <div class="flex-between"><span>📱 UPI Collections:</span><span class="bold">₹${report.system_upi}</span></div>
        <div class="flex-between"><span>💵 Cash Collections:</span><span class="bold">₹${report.system_cash}</span></div>
        <div class="double-divider"></div>
        <div class="bold text-center">--- DRAWER RECONCILIATION ---</div>
        <div class="flex-between"><span>Opening Float:</span><span>₹${report.opening_float}</span></div>
        <div class="flex-between"><span>(+) Cash Sales:</span><span>₹${report.system_cash}</span></div>
        <div class="flex-between"><span>(-) Cash Drops / Petty:</span><span>₹${report.cash_drops || 0}</span></div>
        <div class="divider"></div>
        <div class="flex-between bold"><span>EXPECTED IN DRAWER:</span><span>₹${report.expected_cash}</span></div>
        <div class="flex-between bold" style="font-size: 12px;"><span>PHYSICAL COUNTED:</span><span>₹${report.physical_cash}</span></div>
        <div class="divider"></div>
        <div class="text-center bold" style="font-size: 12px; margin: 6px 0; border: 1.5px solid #000; padding: 4px;">
          VARIANCE: ${statusText}
        </div>
        ${report.notes ? `<div class="divider"></div><div style="font-size: 9.5px;"><span class="bold">Notes:</span> ${report.notes}</div>` : ''}
        <div class="double-divider"></div>
        <div style="margin-top: 25px;">
          <div class="flex-between" style="font-size: 9.5px;">
            <span>______________________<br/>Cashier Signature</span>
            <span style="text-align: right;">______________________<br/>Manager Signature</span>
          </div>
        </div>
        <script>
          window.onload = function() { window.focus(); setTimeout(function() { window.print(); }, 300); }
        </script>
      </body>
      </html>
    `);
    printWindow.document.close();
  };

  useEffect(() => {
    if (startDate && endDate) {
      fetchSales();
    }
  }, [startDate, endDate, dayStartHour]);

  const applyMonthRange = (ym: string) => {
    const [y, m] = ym.split('-').map(Number);
    if (!y || !m) return;
    const firstDay = new Date(y, m - 1, 1);
    const lastDay = new Date(y, m, 0);
    setStartDate(toLocalDateString(firstDay));
    setEndDate(toLocalDateString(lastDay));
  };

  const dailyChartData = useMemo(() => {
    if (!startDate || !endDate) return [];
    const byDate = new Map<string, { dineIn: number; takeaway: number; delivery: number; total: number }>();

    for (const bill of orders) {
      const biz = businessDate(new Date(bill.settled_at || bill.created_at), dayStartHour);
      const entry = byDate.get(biz) || { dineIn: 0, takeaway: 0, delivery: 0, total: 0 };
      const amt = Math.round(Number(bill.grand_total || 0));
      const tbl = String(bill.table_number || '');
      if (/^(Swiggy|Zomato)/i.test(tbl)) {
        entry.delivery += amt;
      } else if (/^Takeaway/i.test(tbl)) {
        entry.takeaway += amt;
      } else {
        entry.dineIn += amt;
      }
      entry.total += amt;
      byDate.set(biz, entry);
    }

    const result: Array<{
      date: string;
      dayLabel: string;
      fullLabel: string;
      dineIn: number;
      takeaway: number;
      delivery: number;
      total: number;
    }> = [];

    const [sy, sm, sd] = startDate.split('-').map(Number);
    const [ey, em, ed] = endDate.split('-').map(Number);
    const cur = new Date(sy, sm - 1, sd);
    const end = new Date(ey, em - 1, ed);
    const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const ord = (n: number) => {
      if (n % 100 >= 11 && n % 100 <= 13) return `${n}th`;
      if (n % 10 === 1) return `${n}st`;
      if (n % 10 === 2) return `${n}nd`;
      if (n % 10 === 3) return `${n}rd`;
      return `${n}th`;
    };

    let guard = 0;
    while (cur <= end && guard < 93) {
      guard++;
      const dateStr = toLocalDateString(cur);
      const d = cur.getDate();
      const row = byDate.get(dateStr) || { dineIn: 0, takeaway: 0, delivery: 0, total: 0 };
      result.push({
        date: dateStr,
        dayLabel: String(d).padStart(2, '0'),
        fullLabel: `${ord(d)} ${monthNames[cur.getMonth()]}`,
        ...row,
      });
      cur.setDate(cur.getDate() + 1);
    }
    return result;
  }, [orders, startDate, endDate, dayStartHour]);

  const dailySerialMap = useMemo(() => {
    const map = new Map<string, number>();
    const countsByDay = new Map<string, number>();
    for (const o of orders) {
      const bizDay = businessDate(new Date(o.settled_at || o.created_at), dayStartHour);
      const nextSerial = (countsByDay.get(bizDay) || 0) + 1;
      countsByDay.set(bizDay, nextSerial);
      map.set(String(o.id), nextSerial);
    }
    return map;
  }, [orders, dayStartHour]);

  const itemSalesData = useMemo(() => {
    const map = new Map<string, { name: string; qty: number; revenue: number; bills: number }>();
    for (const bill of orders) {
      const seenInBill = new Set<string>();
      for (const it of bill.items || []) {
        const rawName = String(it?.name || '').trim();
        if (!rawName) continue;
        const normKey = rawName.toLowerCase();
        const qty = Number(it.qty || 0);
        const price = Number(it.price || 0);
        if (!Number.isFinite(qty) || qty <= 0) continue;
        const existing = map.get(normKey) || { name: rawName, qty: 0, revenue: 0, bills: 0 };
        existing.qty = Math.round((existing.qty + qty) * 1000) / 1000;
        existing.revenue = Math.round((existing.revenue + qty * (Number.isFinite(price) ? price : 0)) * 100) / 100;
        if (!seenInBill.has(normKey)) {
          existing.bills += 1;
          seenInBill.add(normKey);
        }
        map.set(normKey, existing);
      }
    }
    return Array.from(map.values())
      .map((entry) => ({
        ...entry,
        avgPrice: entry.qty > 0 ? Math.round((entry.revenue / entry.qty) * 100) / 100 : 0,
      }))
      .sort((a, b) => (b.qty - a.qty) || (b.revenue - a.revenue));
  }, [orders]);

  const filteredItemSales = useMemo(() => {
    const q = itemSearch.trim().toLowerCase();
    if (!q) return itemSalesData;
    return itemSalesData.filter((it) => it.name.toLowerCase().includes(q));
  }, [itemSalesData, itemSearch]);

  const totalItemsQtySold = useMemo(
    () => Math.round(filteredItemSales.reduce((acc, it) => acc + it.qty, 0) * 1000) / 1000,
    [filteredItemSales],
  );

  const totalItemsRevenue = useMemo(
    () => Math.round(filteredItemSales.reduce((acc, it) => acc + it.revenue, 0)),
    [filteredItemSales],
  );

  const exportItemSalesCSV = () => {
    if (filteredItemSales.length === 0) {
      toast.error("No item sales data to export");
      return;
    }
    const headers = ["Rank", "Dish Name", "Qty Sold", "Bills Count", "Avg Price (Rs)", "Total Amount (Rs)"];
    const rows = filteredItemSales.map((it, idx) => [
      idx + 1,
      `"${it.name.replace(/"/g, '""')}"`,
      it.qty,
      it.bills,
      it.avgPrice,
      Math.round(it.revenue),
    ]);
    const csvContent = "data:text/csv;charset=utf-8," + [headers.join(","), ...rows.map((e) => e.join(","))].join("\n");
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute("download", `Item_Wise_Sales_${startDate}_to_${endDate}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    toast.success("Item-Wise Sales CSV Exported!");
  };

  const printPreviousBill = async (bill: ConsolidatedBill) => {
    const rawTable = String(bill.table_number || "");
    const isDelivery = Boolean(rawTable.match(/^(Swiggy|Zomato|Takeaway)/i));
    const orderType = isDelivery ? rawTable : "Dine-in";
    const location = isDelivery ? "Counter" : `Table ${formatTable(rawTable)}`;
    const formattedDate = formatBillDateTime(bill.settled_at || bill.created_at);
    const { subTot, discAmt, scAmt, gTotal, acAmt, cgst, sgst, roundOff, paidLabel } = getBillTaxSummary(bill);

    const itemsRows = (bill.items || [])
      .map((it) => {
        const qty = Math.round(Number(it.qty || 1) * 1000) / 1000;
        const rate = Number(it.price || 0);
        const amt = Math.round(rate * qty * 100) / 100;
        return `
      <tr>
        <td style="padding: 4px 0; text-align: left; font-weight: 700; word-break: break-word;">${escapeHtml(it.name)}</td>
        <td style="padding: 4px 0; text-align: center; font-weight: 700;">${escapeHtml(qty)}</td>
        <td style="padding: 4px 0; text-align: right; font-weight: 700;">${escapeHtml(rate)}</td>
        <td style="padding: 4px 0; text-align: right; font-weight: 800;">${amt}</td>
      </tr>
    `;
      })
      .join("");

    const invoiceHtml = `
      <!DOCTYPE html>
      <html>
        <head>
          <title>Bill - ${escapeHtml(location)}</title>
          <style>
            @page { margin: 0; size: ${isDelivery ? "72mm auto" : "80mm auto"}; }
            * { box-sizing: border-box; }
            html, body { width: 100%; max-width: 100%; overflow-x: hidden; background: #fff; }
            @media print { .no-print { display: none !important; } }
            body {
              font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, monospace;
              color: #000;
              font-weight: 700;
              width: 70mm;
              max-width: 100%;
              margin: 0 auto;
              padding: 2mm 2mm;
              font-size: 13px;
              line-height: 1.38;
              overflow: hidden;
            }
            .text-center { text-align: center; }
            .text-right { text-align: right; }
            .text-left { text-align: left; }
            .bold { font-weight: 900; }
            .divider { border-bottom: 1.5px dashed #000; margin: 7px 0; }
            .header-title { font-size: 18px; font-weight: 900; letter-spacing: 0.4px; margin: 0 0 3px 0; color: #000; }
            .header-sub { font-size: 11px; font-weight: 700; color: #000; margin: 1.5px 0; line-height: 1.28; }
            .meta-grid { width: 100%; font-size: 12px; font-weight: 700; color: #000; margin: 4px 0; }
            .meta-grid td { padding: 2px 0; color: #000; }
            .items-table { width: 100%; max-width: 100%; table-layout: fixed; border-collapse: collapse; font-size: 12px; font-weight: 700; color: #000; margin: 4px 0; }
            .items-table th { font-size: 11.5px; font-weight: 900; text-transform: uppercase; padding: 4px 0; border-top: 1.5px dashed #000; border-bottom: 1.5px dashed #000; color: #000; }
            .items-table th, .items-table td { overflow-wrap: anywhere; }
            .items-table th:not(:first-child), .items-table td:not(:first-child) { white-space: nowrap; }
            .calc-row, .total-row { display: grid; grid-template-columns: minmax(0, 1fr) auto; column-gap: 2mm; width: 100%; padding: 2px 0; color: #000; }
            .calc-row { font-size: 12px; font-weight: 700; }
            .calc-row > :last-child, .total-row > :last-child { text-align: right; white-space: nowrap; }
            .calc-row > :first-child, .total-row > :first-child { min-width: 0; overflow-wrap: anywhere; }
            .total-row { font-size: 15.5px; font-weight: 900; padding: 4px 0; }
            .footer-text { font-size: 12.5px; font-weight: 900; margin: 6px 0 2px 0; color: #000; }
          </style>
        </head>
        <body>
          <div class="text-center">
            <div class="header-title">${escapeHtml(BRAND.name)}</div>
            <div class="header-sub">${escapeHtml(BRAND.fullAddress)}</div>
            ${(BRAND.gstin || BRAND.fssai) ? `<div class="header-sub">${escapeHtml([BRAND.gstin ? `GSTIN: ${BRAND.gstin}` : "", BRAND.fssai ? `FSSAI: ${BRAND.fssai}` : ""].filter(Boolean).join(" • "))}</div>` : ""}
            <div class="header-sub">Contact: ${escapeHtml(BRAND.phone)}</div>
          </div>
          <div class="divider"></div>
          <div class="text-center bold" style="font-size: 13px; letter-spacing: 1.5px; margin: 2px 0;">TAX INVOICE</div>
          <div class="divider"></div>
          <table class="meta-grid">
            <tr><td class="text-left" style="width:35%;">Date</td><td class="text-right bold">${escapeHtml(formattedDate)}</td></tr>
            <tr><td class="text-left">Type</td><td class="text-right bold">${escapeHtml(orderType)}</td></tr>
            <tr><td class="text-left">Location</td><td class="text-right bold">${escapeHtml(location)}</td></tr>
          </table>
          <table class="items-table">
            <thead>
              <tr>
                <th class="text-left" style="width: 48%;">Item</th>
                <th class="text-center" style="width: 14%;">Qty</th>
                <th class="text-right" style="width: 18%;">Rate</th>
                <th class="text-right" style="width: 20%;">Amt</th>
              </tr>
            </thead>
            <tbody>${itemsRows}</tbody>
          </table>
          <div class="divider"></div>
          <div class="calc-row"><span>Subtotal</span><span>₹${subTot}</span></div>
          ${discAmt > 0 ? `<div class="calc-row" style="font-weight:900;"><span>Discount</span><span>-₹${discAmt}</span></div>` : ""}
          <div class="calc-row"><span>CGST (2.5%)</span><span>₹${cgst}</span></div>
          <div class="calc-row"><span>SGST (2.5%)</span><span>₹${sgst}</span></div>
          ${acAmt > 0 ? `<div class="calc-row"><span>${escapeHtml(billing.acLabel)}</span><span>₹${acAmt}</span></div>` : ""}
          ${scAmt > 0 ? `<div class="calc-row"><span>Service Charge (5%)</span><span>₹${scAmt}</span></div>` : ""}
          ${Number(roundOff) !== 0 ? `<div class="calc-row"><span>Round Off</span><span>${roundOff}</span></div>` : ""}
          <div class="divider"></div>
          <div class="total-row"><span>GRAND TOTAL</span><span>₹${gTotal}</span></div>
          <div class="divider"></div>
          ${paidLabel ? `<div class="text-center bold" style="font-size: 13px; margin: 4px 0 2px 0; letter-spacing: 0.5px; border: 1.5px solid #000; padding: 3px 4px; border-radius: 4px;">${escapeHtml(paidLabel)}</div>` : ""}
          <div class="text-center bold" style="font-size: 10.5px; color: #000; margin-bottom: 4px;">Taxes as applicable</div>
          <div class="text-center"><div class="footer-text">Thank you! Please visit again!</div></div>
          <script>
            window.onload = function() {
              window.focus();
              setTimeout(function() { window.print(); window.close(); }, 350);
            };
          </script>
        </body>
      </html>
    `;

    const res = await printFinalCustomerBill("bill", invoiceHtml);
    if (res !== "manual") return;

    const printWindow = window.open("", "", "width=420,height=700");
    if (!printWindow) {
      toast.error("Please allow popups to print bills");
      return;
    }
    printWindow.document.open();
    printWindow.document.write(invoiceHtml);
    printWindow.document.close();
  };

  const downloadPreviousBillPdf = (bill: ConsolidatedBill) => {
    try {
      const rawTable = String(bill.table_number || "");
      const isDelivery = Boolean(rawTable.match(/^(Swiggy|Zomato|Takeaway)/i));
      const orderType = isDelivery ? rawTable : "Dine-in";
      const location = isDelivery ? "Counter" : `Table ${formatTable(rawTable)}`;
      const formattedDate = formatBillDateTime(bill.settled_at || bill.created_at);
      const { subTot, discAmt, scAmt, gTotal, acAmt, cgst, sgst, roundOff, paidLabel } = getBillTaxSummary(bill);

      const items = bill.items || [];
      const lineCount = items.reduce((sum, it) => sum + Math.max(1, Math.ceil(String(it.name || "").length / 20)), 0);
      const dynamicHeight = Math.max(135, 92 + lineCount * 4.5 + (discAmt > 0 ? 5 : 0) + (acAmt > 0 ? 5 : 0) + (scAmt > 0 ? 5 : 0) + (paidLabel ? 10 : 0));

      const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: [80, dynamicHeight] });
      const left = 5;
      const right = 75;
      const center = 40;
      let y = 8;

      doc.setTextColor(0, 0, 0);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(11);
      const nameLines = doc.splitTextToSize(BRAND.name, 70);
      doc.text(nameLines, center, y, { align: "center" });
      y += nameLines.length * 4.6 + 1;

      doc.setFont("helvetica", "normal");
      doc.setFontSize(7.5);
      const addrLines = doc.splitTextToSize(BRAND.fullAddress, 70);
      doc.text(addrLines, center, y, { align: "center" });
      y += addrLines.length * 3.4;

      const regLine = [BRAND.gstin ? `GSTIN: ${BRAND.gstin}` : "", BRAND.fssai ? `FSSAI: ${BRAND.fssai}` : ""].filter(Boolean).join(" • ");
      if (regLine) {
        doc.text(regLine, center, y, { align: "center", maxWidth: 70 });
        y += 3.6;
      }
      doc.text(`Contact: ${BRAND.phone}`, center, y, { align: "center" });
      y += 3.5;

      doc.setLineDashPattern([1.2, 1.2], 0);
      doc.line(left, y, right, y);
      y += 4.5;

      doc.setFont("helvetica", "bold");
      doc.setFontSize(9.5);
      doc.text("TAX INVOICE", center, y, { align: "center" });
      y += 2.5;
      doc.line(left, y, right, y);
      y += 4.5;

      doc.setFontSize(8);
      const drawMeta = (label: string, val: string) => {
        doc.setFont("helvetica", "normal");
        doc.text(label, left, y);
        doc.setFont("helvetica", "bold");
        doc.text(val, right, y, { align: "right" });
        y += 4;
      };
      drawMeta("Date", formattedDate);
      drawMeta("Type", orderType);
      drawMeta("Location", location);

      doc.line(left, y, right, y);
      y += 4;
      doc.setFont("helvetica", "bold");
      doc.setFontSize(7.8);
      doc.text("ITEM", left, y);
      doc.text("QTY", 46, y, { align: "center" });
      doc.text("RATE", 58, y, { align: "right" });
      doc.text("AMT", right, y, { align: "right" });
      y += 2;
      doc.line(left, y, right, y);
      y += 4;

      doc.setFont("helvetica", "normal");
      for (const it of items) {
        const qty = Math.round(Number(it.qty || 1) * 1000) / 1000;
        const rate = Number(it.price || 0);
        const amt = Math.round(rate * qty * 100) / 100;
        const wrappedName = doc.splitTextToSize(String(it.name || "Item"), 34);
        doc.text(wrappedName, left, y);
        doc.text(String(qty), 46, y, { align: "center" });
        doc.text(String(rate), 58, y, { align: "right" });
        doc.setFont("helvetica", "bold");
        doc.text(String(amt), right, y, { align: "right" });
        doc.setFont("helvetica", "normal");
        y += wrappedName.length * 3.8 + 0.8;
      }

      doc.line(left, y, right, y);
      y += 4;
      const drawCalc = (label: string, val: string, bold = false) => {
        doc.setFont("helvetica", bold ? "bold" : "normal");
        doc.setFontSize(8);
        doc.text(label, left, y);
        doc.text(val, right, y, { align: "right" });
        y += 4;
      };
      drawCalc("Subtotal", `Rs. ${subTot}`);
      if (discAmt > 0) drawCalc("Discount", `-Rs. ${discAmt}`, true);
      drawCalc("CGST (2.5%)", `Rs. ${cgst}`);
      drawCalc("SGST (2.5%)", `Rs. ${sgst}`);
      if (acAmt > 0) drawCalc(billing.acLabel, `Rs. ${acAmt}`);
      if (scAmt > 0) drawCalc("Service Charge (5%)", `Rs. ${scAmt}`);
      if (Number(roundOff) !== 0) drawCalc("Round Off", String(roundOff));

      doc.line(left, y, right, y);
      y += 4.8;
      doc.setFont("helvetica", "bold");
      doc.setFontSize(10.5);
      doc.text("GRAND TOTAL", left, y);
      doc.text(`Rs. ${gTotal}`, right, y, { align: "right" });
      y += 3;
      doc.line(left, y, right, y);
      y += 4.5;

      if (paidLabel) {
        doc.setLineDashPattern([], 0);
        doc.rect(left, y - 3, 70, 5.5);
        doc.setFontSize(8.5);
        doc.text(paidLabel.replace("•", "-"), center, y + 0.8, { align: "center" });
        y += 6;
      }

      doc.setFont("helvetica", "normal");
      doc.setFontSize(7.5);
      doc.text("Taxes as applicable", center, y, { align: "center" });
      y += 4;
      doc.setFont("helvetica", "bold");
      doc.setFontSize(8.5);
      doc.text("Thank you! Please visit again!", center, y, { align: "center" });

      const safeChannel = formatTable(rawTable).replace(/[^a-zA-Z0-9_-]+/g, "_") || "Table";
      const billDay = toLocalDateString(new Date(bill.settled_at || bill.created_at));
      doc.save(`${BRAND.filePrefix}_Bill_${safeChannel}_${billDay}.pdf`);
      toast.success("Bill PDF downloaded!");
    } catch (err) {
      console.error("Failed to generate bill PDF:", err);
      toast.error("Could not generate Bill PDF.");
    }
  };

  const fetchSales = async () => {
    setLoading(true);
    try {
    
    // We need to fetch up to the end of the selected end date
    const [sY, sM, sD] = startDate.split('-').map(Number);
    const startObj = new Date(sY, sM - 1, sD, dayStartHour, 0, 0, 0);
    
    const [eY, eM, eD] = endDate.split('-').map(Number);
    const endObj = new Date(eY, eM - 1, eD + 1, dayStartHour, 0, 0, -1); // business day ends at the next day's start hour

    let consolidatedData: ConsolidatedBill[] | null = null;
    let error: any = null;
    try {
      const [salesRes, paidRes, billingRes, tablesRes] = await Promise.all([
        fetch(`/api/orders?status=completed&limit=5000&from=${encodeURIComponent(startObj.toISOString())}&to=${encodeURIComponent(endObj.toISOString())}`, { cache: 'no-store' }),
        fetch('/api/orders?status=paid&limit=5000', { cache: 'no-store' }),
        fetch('/api/billing-settings', { cache: 'no-store' }).catch(() => null),
        fetch('/api/admin/tables', { cache: 'no-store' }).catch(() => null),
      ]);
      const [salesJson, paidJson, billingJson, tablesJson] = await Promise.all([
        salesRes.ok ? salesRes.json() : null,
        paidRes.ok ? paidRes.json() : null,
        billingRes && billingRes.ok ? billingRes.json().catch(() => null) : null,
        tablesRes && tablesRes.ok ? tablesRes.json().catch(() => null) : null,
      ]);
      if (Array.isArray(tablesJson?.sections) && tablesJson.sections.length > 0) {
        setSections(tablesJson.sections);
      } else if (Array.isArray(billingJson?.tableSections) && billingJson.tableSections.length > 0) {
        setSections(billingJson.tableSections);
      }
      if (salesJson?.success && paidJson?.success) {
        const inRangePaidBills = consolidateOrders(paidJson.orders || []).filter(bill => {
          const paidAt = new Date(bill.settled_at || bill.created_at).getTime();
          return paidAt >= startObj.getTime() && paidAt <= endObj.getTime();
        });
        consolidatedData = [...consolidateOrders(salesJson.orders || []), ...inRangePaidBills]
          .sort((a, b) => new Date(a.settled_at || a.created_at).getTime() - new Date(b.settled_at || b.created_at).getTime());
      } else error = new Error('Failed to load sales');
    } catch (e) { error = e; }

    if (error) {
      console.error(error);
      toast.error("Failed to load sales data");
    } else if (consolidatedData) {
      const consolidated = consolidatedData;
      setOrders(consolidated);
      
      const rev = consolidated.reduce((acc, b) => acc + b.grand_total, 0);
      const net = consolidated.reduce((acc, b) => acc + Math.max(0, b.subtotal - (b.discount || 0)), 0);
      const gst = consolidated.reduce((acc, b) => acc + b.gst, 0);
      const sc = consolidated.reduce((acc, b) => acc + (b.service_charge || 0), 0);
      
      let cash = 0;
      let upi = 0;
      let other = 0;

      consolidated.forEach(b => {
        if (b.payment_method === 'CASH') {
          cash += b.grand_total;
        } else if (b.payment_method === 'UPI') {
          upi += b.grand_total;
        } else if (b.payment_method === 'SPLIT') {
          const splitCash = typeof b.split_cash === 'number' ? b.split_cash : Math.round(b.grand_total / 2);
          const splitUpi = typeof b.split_upi === 'number' ? b.split_upi : (b.grand_total - splitCash);
          cash += splitCash;
          upi += splitUpi;
        } else {
          other += b.grand_total;
        }
      });

      setTotalRevenue(rev);
      setTotalNetSales(net);
      setTotalGst(gst);
      setTotalServiceCharge(sc);
      setTotalTaxAndCharges(gst + sc);
      setTotalCash(cash);
      setTotalUpi(upi);
      setTotalOther(other);
      setTotalOrders(consolidated.length);
    }
    
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  const exportCSV = () => {
    if (orders.length === 0) return toast.error("No data to export");
    
    let csvContent = "Bill ID,Table,KOTs,Payment Mode,Paid Time,Order Time,Gross Subtotal (Rs),Discount (Rs),Net Food (Rs),GST 5% (Rs),CGST 2.5% (Rs),SGST 2.5% (Rs),Service Charge (Rs),Grand Total (Rs),Status,Items\n";
    
    orders.forEach(o => {
      const paidDate = new Date(o.settled_at || o.created_at);
      const orderDate = new Date(o.created_at);
      const paidStr = `${paidDate.toLocaleDateString()} ${paidDate.toLocaleTimeString()}`;
      const orderStr = `${orderDate.toLocaleDateString()} ${orderDate.toLocaleTimeString()}`;
      
      const itemsStr = o.items.map(i => `${i.qty}x ${i.name}`).join(' | ').replace(/"/g, '""');
      const netFood = Math.max(0, o.subtotal - (o.discount || 0));
      const cgst = (netFood * 0.025).toFixed(2);
      const sgst = (netFood * 0.025).toFixed(2);

      csvContent += `"${o.id}","${formatTable(o.table_number)}","${o.kot_count}","${o.payment_method}","${paidStr}","${orderStr}","${o.subtotal}","${o.discount || 0}","${netFood}","${o.gst}","${cgst}","${sgst}","${o.service_charge}","${o.grand_total}","${o.status}","${itemsStr}"\n`;
    });
    
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.setAttribute("href", url);
    link.setAttribute("download", `Hotel_White_Bliss_GST_Sales_${startDate}_to_${endDate}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    
    toast.success("GST Sales CSV Exported successfully!");
  };

  return (
    <div className="min-h-screen bg-gray-50 p-3 sm:p-6 lg:p-10 font-sans w-full max-w-full overflow-x-hidden">
      <div className="max-w-7xl mx-auto">
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center mb-6 gap-3">
          <div>
            <h1 className="text-2xl sm:text-3xl font-bold text-gray-900">Detailed Sales Report</h1>
            <p className="text-gray-500 text-xs sm:text-sm mt-0.5">Track and tally your end-of-month sales perfectly.</p>
          </div>
          
          <button 
            onClick={exportCSV}
            className="w-full sm:w-auto flex items-center justify-center gap-2 bg-green-600 text-white px-5 py-2.5 rounded-xl font-bold hover:bg-green-700 transition shadow-sm text-sm"
          >
            <Download size={18} /> Export to CSV
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="flex flex-wrap items-center gap-3 mb-6 border-b border-gray-200 pb-3">
          <button
            onClick={() => setSalesTab('orders')}
            className={`flex items-center gap-2 px-4 py-2.5 rounded-xl font-bold text-sm transition ${
              salesTab === 'orders'
                ? 'bg-blue-600 text-white shadow-sm shadow-blue-500/20'
                : 'bg-white text-gray-600 hover:bg-gray-100 border border-gray-200'
            }`}
          >
            <Receipt size={17} />
            Invoices & Orders Audit
          </button>
          <button
            onClick={() => setSalesTab('items')}
            className={`flex items-center gap-2 px-4 py-2.5 rounded-xl font-bold text-sm transition ${
              salesTab === 'items'
                ? 'bg-emerald-600 text-white shadow-sm shadow-emerald-500/20'
                : 'bg-white text-gray-600 hover:bg-gray-100 border border-gray-200'
            }`}
          >
            <FileText size={17} />
            Item-Wise Sales (Qty)
          </button>
          <button
            onClick={() => setSalesTab('zreports')}
            className={`flex items-center gap-2 px-4 py-2.5 rounded-xl font-bold text-sm transition ${
              salesTab === 'zreports'
                ? 'bg-purple-600 text-white shadow-sm shadow-purple-500/20'
                : 'bg-white text-gray-600 hover:bg-gray-100 border border-gray-200'
            }`}
          >
            <Moon size={17} />
            Cash Drawer Z-Reports (Day Close)
          </button>
          <button
            onClick={openDailyCollection}
            className="ml-auto flex items-center gap-2 px-4 py-2.5 rounded-xl font-bold text-sm bg-amber-600 hover:bg-amber-700 text-white shadow-sm transition"
          >
            <Moon size={17} />
            Start Daily Collection
          </button>
        </div>

        {salesTab !== 'zreports' && (
          /* Shared Filters for Invoices & Item-Wise Sales */
          <div className="bg-white p-5 rounded-2xl shadow-sm border border-gray-100 space-y-4 mb-8">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="inline-flex rounded-xl bg-gray-100 p-1">
                  <button
                    type="button"
                    onClick={() => {
                      setFilterMode('single');
                      const single = startDate || businessDate(new Date(), dayStartHour);
                      setStartDate(single);
                      setEndDate(single);
                    }}
                    className={`px-3 py-1.5 text-xs font-bold rounded-lg transition ${filterMode === 'single' ? 'bg-white text-gray-900 shadow-xs' : 'text-gray-600 hover:text-gray-900'}`}
                  >
                    Single Day
                  </button>
                  <button
                    type="button"
                    onClick={() => setFilterMode('range')}
                    className={`px-3 py-1.5 text-xs font-bold rounded-lg transition ${filterMode === 'range' ? 'bg-white text-gray-900 shadow-xs' : 'text-gray-600 hover:text-gray-900'}`}
                  >
                    Date Range
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setFilterMode('month');
                      applyMonthRange(selectedMonth);
                    }}
                    className={`px-3 py-1.5 text-xs font-bold rounded-lg transition ${filterMode === 'month' ? 'bg-white text-gray-900 shadow-xs' : 'text-gray-600 hover:text-gray-900'}`}
                  >
                    Month Chart
                  </button>
                </div>

                {/* Quick Presets */}
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => {
                      const today = businessDate(new Date(), dayStartHour);
                      setFilterMode('single');
                      setStartDate(today);
                      setEndDate(today);
                    }}
                    className="px-3 py-1.5 text-xs font-bold rounded-lg border border-gray-200 hover:bg-gray-100 text-gray-700 transition"
                  >
                    Today
                  </button>
                  <button
                    onClick={() => {
                      const [ty, tm, td] = businessDate(new Date(), dayStartHour).split('-').map(Number);
                      const yestStr = toLocalDateString(new Date(ty, tm - 1, td - 1));
                      setFilterMode('single');
                      setStartDate(yestStr);
                      setEndDate(yestStr);
                    }}
                    className="px-3 py-1.5 text-xs font-bold rounded-lg border border-gray-200 hover:bg-gray-100 text-gray-700 transition"
                  >
                    Yesterday
                  </button>
                  <button
                    onClick={() => {
                      const now = new Date();
                      const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
                      setSelectedMonth(ym);
                      setFilterMode('month');
                      applyMonthRange(ym);
                    }}
                    className="px-3 py-1.5 text-xs font-bold rounded-lg border border-gray-200 hover:bg-gray-100 text-gray-700 transition"
                  >
                    This Month
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-6">
                {filterMode === 'single' && (
                  <div className="flex items-center gap-3">
                    <Calendar className="text-gray-400" size={20} />
                    <div>
                      <p className="text-xs font-bold text-gray-500 uppercase tracking-wider mb-1">Select Date</p>
                      <input
                        type="date"
                        value={startDate}
                        onChange={e => {
                          setStartDate(e.target.value);
                          setEndDate(e.target.value);
                        }}
                        className="border border-gray-200 rounded-lg p-2 font-medium focus:outline-none focus:border-blue-500"
                      />
                    </div>
                  </div>
                )}

                {filterMode === 'range' && (
                  <>
                    <div className="flex items-center gap-3">
                      <Calendar className="text-gray-400" size={20} />
                      <div>
                        <p className="text-xs font-bold text-gray-500 uppercase tracking-wider mb-1">Start Date</p>
                        <input
                          type="date"
                          value={startDate}
                          onChange={e => setStartDate(e.target.value)}
                          className="border border-gray-200 rounded-lg p-2 font-medium focus:outline-none focus:border-blue-500"
                        />
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="text-gray-300 font-bold hidden md:block">→</span>
                      <div>
                        <p className="text-xs font-bold text-gray-500 uppercase tracking-wider mb-1">End Date</p>
                        <input
                          type="date"
                          value={endDate}
                          onChange={e => setEndDate(e.target.value)}
                          className="border border-gray-200 rounded-lg p-2 font-medium focus:outline-none focus:border-blue-500"
                        />
                      </div>
                    </div>
                  </>
                )}

                {filterMode === 'month' && (
                  <div className="flex items-center gap-3">
                    <Calendar className="text-gray-400" size={20} />
                    <div>
                      <p className="text-xs font-bold text-gray-500 uppercase tracking-wider mb-1">Select Month</p>
                      <input
                        type="month"
                        value={selectedMonth}
                        onChange={e => {
                          setSelectedMonth(e.target.value);
                          applyMonthRange(e.target.value);
                        }}
                        className="border border-gray-200 rounded-lg p-2 font-medium focus:outline-none focus:border-blue-500"
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>
        )}

        {salesTab === 'orders' ? (
          <>
            {/* Petpooja-style Daily Sales Breakdown Chart (shown when viewing Month or multi-day range) */}
            {(filterMode === 'month' || dailyChartData.length > 1) && dailyChartData.length > 0 && (
              <div className="bg-gradient-to-br from-[#0f3d7a] to-[#08244b] text-white p-5 sm:p-6 rounded-2xl shadow-md mb-8">
                <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                  <div>
                    <p className="text-[11px] font-bold uppercase tracking-wider text-blue-200">Total Sales ({startDate} → {endDate})</p>
                    <div className="flex items-baseline gap-3 mt-1">
                      <span className="text-2xl sm:text-3xl font-black">₹{totalRevenue.toLocaleString('en-IN')}</span>
                      <span className="text-xs font-semibold text-blue-200">{totalOrders} Orders</span>
                    </div>
                  </div>
                  <p className="text-xs text-blue-200">Hover or drag across dates for Dine-in / Takeaway / Delivery</p>
                </div>

                <div className="h-56 sm:h-64 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={dailyChartData} margin={{ top: 10, right: 10, left: -15, bottom: 0 }}>
                      <defs>
                        <linearGradient id="salesBlueFill" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#38bdf8" stopOpacity={0.5} />
                          <stop offset="95%" stopColor="#38bdf8" stopOpacity={0.05} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.12)" vertical={false} />
                      <XAxis dataKey="dayLabel" stroke="#bfdbfe" tick={{ fill: '#bfdbfe', fontSize: 11 }} tickLine={false} axisLine={false} />
                      <YAxis stroke="#bfdbfe" tick={{ fill: '#bfdbfe', fontSize: 11 }} tickLine={false} axisLine={false} tickFormatter={(v) => v >= 1000 ? `${Math.round(v / 1000)}k` : String(v)} />
                      <Tooltip
                        cursor={{ stroke: '#ffffff', strokeWidth: 1.5 }}
                        content={({ active, payload }) => {
                          if (!active || !payload || !payload.length) return null;
                          const d = payload[0].payload;
                          return (
                            <div className="bg-white text-gray-900 rounded-xl shadow-xl border border-gray-200 px-3.5 py-2.5 text-xs space-y-1 min-w-[165px]">
                              <p className="font-black text-gray-900 border-b border-gray-100 pb-1">{d.fullLabel}</p>
                              <div className="flex items-center justify-between gap-4">
                                <span className="flex items-center gap-1.5 text-gray-600"><span className="w-2 h-2 rounded-full bg-emerald-500"></span>Dine In</span>
                                <span className="font-bold">₹{Number(d.dineIn).toLocaleString('en-IN')}</span>
                              </div>
                              <div className="flex items-center justify-between gap-4">
                                <span className="flex items-center gap-1.5 text-gray-600"><span className="w-2 h-2 rounded-full bg-amber-500"></span>Take Away</span>
                                <span className="font-bold">₹{Number(d.takeaway).toLocaleString('en-IN')}</span>
                              </div>
                              <div className="flex items-center justify-between gap-4">
                                <span className="flex items-center gap-1.5 text-gray-600"><span className="w-2 h-2 rounded-full bg-rose-500"></span>Delivery</span>
                                <span className="font-bold">₹{Number(d.delivery).toLocaleString('en-IN')}</span>
                              </div>
                              <div className="flex items-center justify-between gap-4 border-t border-gray-100 pt-1 font-black text-gray-900">
                                <span>Total</span>
                                <span>₹{Number(d.total).toLocaleString('en-IN')}</span>
                              </div>
                            </div>
                          );
                        }}
                      />
                      <Area
                        type="monotone"
                        dataKey="total"
                        stroke="#7dd3fc"
                        strokeWidth={2.5}
                        fill="url(#salesBlueFill)"
                        activeDot={{ r: 5, fill: '#ffffff', stroke: '#0284c7', strokeWidth: 2 }}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              </div>
            )}

            {/* Summary Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4 mb-8">
              <div className="bg-white p-5 rounded-2xl shadow-sm border border-gray-100">
                <p className="text-gray-500 text-xs font-bold uppercase tracking-wider mb-1">Gross Collections</p>
                <p className="text-2xl lg:text-3xl font-black text-emerald-600">₹{totalRevenue}</p>
                <p className="text-[11px] text-gray-400 mt-1">Total revenue collected</p>
              </div>
              <div className="bg-white p-5 rounded-2xl shadow-sm border border-gray-100">
                <p className="text-gray-500 text-xs font-bold uppercase tracking-wider mb-1">Net Food Sales</p>
                <p className="text-2xl lg:text-3xl font-black text-gray-900">₹{totalNetSales}</p>
                <p className="text-[11px] text-gray-400 mt-1">Taxable kitchen revenue</p>
              </div>
              <div className="bg-white p-5 rounded-2xl shadow-sm border border-gray-100">
                <div className="flex items-center justify-between mb-1">
                  <p className="text-gray-500 text-xs font-bold uppercase tracking-wider">Taxes & Charges</p>
                  <span className="text-[10px] bg-amber-100 text-amber-800 font-bold px-1.5 py-0.5 rounded">Tax + SC</span>
                </div>
                <p className="text-2xl lg:text-3xl font-black text-amber-700">₹{totalTaxAndCharges}</p>
                <p className="text-[11px] text-gray-500 font-mono mt-1">
                  GST: ₹{totalGst} {totalServiceCharge > 0 ? `| SC: ₹${totalServiceCharge}` : ''}
                </p>
              </div>
              <div className="bg-white p-5 rounded-2xl shadow-sm border border-gray-100">
                <p className="text-gray-500 text-xs font-bold uppercase tracking-wider mb-1">Mode Breakdown</p>
                <div className="space-y-1 mt-1 font-mono text-xs">
                  <div className="flex justify-between font-bold text-blue-700">
                    <span>💵 Cash:</span> <span>₹{totalCash}</span>
                  </div>
                  <div className="flex justify-between font-bold text-purple-700">
                    <span>📱 UPI:</span> <span>₹{totalUpi}</span>
                  </div>
                  {totalOther > 0 && (
                    <div className="flex justify-between font-bold text-amber-700">
                      <span>🛵 Online / Other:</span> <span>₹{totalOther}</span>
                    </div>
                  )}
                </div>
              </div>
              <div className="bg-white p-5 rounded-2xl shadow-sm border border-gray-100">
                <p className="text-gray-500 text-xs font-bold uppercase tracking-wider mb-1">Settled Bills</p>
                <p className="text-2xl lg:text-3xl font-black text-blue-600">{totalOrders}</p>
                <p className="text-[11px] text-gray-400 mt-1">
                  Avg Bill: ₹{totalOrders > 0 ? Math.round(totalRevenue / totalOrders) : 0}
                </p>
              </div>
            </div>

            {/* Data Table */}
            <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-gray-50 text-gray-500 text-sm border-b border-gray-100">
                      <th className="p-4 font-bold">Serial No.</th>
                      <th className="p-4 font-bold">Settled / Paid Time</th>
                      <th className="p-4 font-bold">Bill ID</th>
                      <th className="p-4 font-bold">Table / Channel</th>
                      <th className="p-4 font-bold">KOTs</th>
                      <th className="p-4 font-bold">Net Food (₹)</th>
                      <th className="p-4 font-bold">Tax & Charges (₹)</th>
                      <th className="p-4 font-bold">Grand Total (₹)</th>
                      <th className="p-4 font-bold">Payment</th>
                      <th className="p-4 font-bold">Status</th>
                      <th className="p-4 font-bold text-right">Bill / Download</th>
                    </tr>
                  </thead>
                  <tbody className="text-sm">
                    {loading ? (
                      <tr><td colSpan={11} className="p-8 text-center text-gray-400">Loading sales data...</td></tr>
                    ) : orders.length === 0 ? (
                      <tr><td colSpan={11} className="p-8 text-center text-gray-400 font-medium">No sales found in this date range.</td></tr>
                    ) : (
                      orders.map((o, idx) => {
                        const paidDate = new Date(o.settled_at || o.created_at);
                        const orderDate = new Date(o.created_at);

                        return (
                          <tr key={o.id} className="border-b border-gray-50 hover:bg-gray-50 transition">
                            <td className="p-4 font-mono font-black text-gray-900">
                              #{dailySerialMap.get(String(o.id)) ?? idx + 1}
                            </td>
                            <td className="p-4">
                              <div className="font-bold text-gray-800">{paidDate.toLocaleDateString()}</div>
                              <div className="text-xs text-emerald-600 font-semibold">
                                ✓ Paid: {paidDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                              </div>
                              {o.created_at !== o.settled_at && (
                                <div className="text-[11px] text-gray-400">
                                  Order: {orderDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                                </div>
                              )}
                            </td>
                            <td className="p-4 text-gray-500 font-mono text-xs">#{o.id}</td>
                            <td className="p-4 font-bold">{formatTable(o.table_number)}</td>
                            <td className="p-4">
                              <span className="text-xs font-bold text-gray-700 bg-gray-100 px-2 py-0.5 rounded-md">
                                {o.kot_count} {o.kot_count === 1 ? 'KOT' : 'KOTs'}
                              </span>
                            </td>
                            <td className="p-4 font-mono font-medium text-gray-700">
                              <div>₹{Math.max(0, o.subtotal - (o.discount || 0))}</div>
                              {Boolean(o.discount && o.discount > 0) && <div className="text-[10px] text-emerald-600">Disc: -₹{o.discount}</div>}
                            </td>
                            <td className="p-4 font-mono">
                              <div className="font-bold text-amber-700">₹{o.gst + (o.service_charge || 0)}</div>
                              <div className="text-[10px] text-gray-400">
                                GST: ₹{o.gst} {o.service_charge > 0 ? `• SC: ₹${o.service_charge}` : ''}
                              </div>
                            </td>
                            <td className="p-4 font-bold text-gray-900 font-mono text-base">₹{o.grand_total}</td>
                            <td className="p-4">
                              {o.payment_method === 'UPI' && <span className="bg-purple-100 text-purple-700 px-2 py-1 rounded text-xs font-bold uppercase tracking-wider">📱 UPI</span>}
                              {o.payment_method === 'CASH' && <span className="bg-green-100 text-green-700 px-2 py-1 rounded text-xs font-bold uppercase tracking-wider">💵 CASH</span>}
                              {o.payment_method === 'SWIGGY' && <span className="bg-orange-100 text-orange-700 px-2 py-1 rounded text-xs font-bold uppercase tracking-wider">🟠 Swiggy</span>}
                              {o.payment_method === 'ZOMATO' && <span className="bg-red-100 text-red-700 px-2 py-1 rounded text-xs font-bold uppercase tracking-wider">🔴 Zomato</span>}
                              {o.payment_method === 'SPLIT' && (
                                <div className="space-y-0.5">
                                  <span className="inline-block bg-blue-100 text-blue-700 px-2 py-1 rounded text-xs font-bold uppercase tracking-wider">🔀 SPLIT</span>
                                  {(typeof o.split_cash === 'number' || typeof o.split_upi === 'number') && (
                                    <div className="text-[10px] text-gray-500 font-semibold">
                                      Cash ₹{o.split_cash ?? Math.round(o.grand_total / 2)} • UPI ₹{o.split_upi ?? (o.grand_total - (o.split_cash ?? Math.round(o.grand_total / 2)))}
                                    </div>
                                  )}
                                </div>
                              )}
                              {o.payment_method && !['UPI', 'CASH', 'SWIGGY', 'ZOMATO', 'SPLIT', 'UNKNOWN'].includes(o.payment_method) && (
                                <span className="bg-gray-100 text-gray-700 px-2 py-1 rounded text-xs font-bold uppercase tracking-wider">{o.payment_method}</span>
                              )}
                              {(o.payment_method === 'UNKNOWN' || !o.payment_method) && <span className="text-gray-400 text-xs font-bold">-</span>}
                            </td>
                            <td className="p-4">
                              <span className="bg-gray-100 text-gray-600 px-2 py-1 rounded text-xs font-bold uppercase tracking-wider">
                                {o.status}
                              </span>
                            </td>
                            <td className="p-4 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => downloadPreviousBillPdf(o)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 font-bold text-xs border border-emerald-200 transition"
                                  title="Download 80mm Bill PDF"
                                >
                                  <Download size={13} /> PDF
                                </button>
                                <button
                                  type="button"
                                  onClick={() => printPreviousBill(o)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-gray-100 hover:bg-gray-200 text-gray-800 font-bold text-xs border border-gray-200 transition"
                                  title="Print 80mm Bill"
                                >
                                  <Printer size={13} /> Print
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        ) : salesTab === 'items' ? (
          /* Item-Wise Sales (Qty) Tab */
          <div className="space-y-6">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="bg-white p-5 rounded-2xl shadow-sm border border-gray-100">
                <p className="text-gray-500 text-xs font-bold uppercase tracking-wider mb-1">Unique Items Sold</p>
                <p className="text-2xl lg:text-3xl font-black text-gray-900">{filteredItemSales.length}</p>
                <p className="text-[11px] text-gray-400 mt-1">Distinct dishes ordered</p>
              </div>
              <div className="bg-white p-5 rounded-2xl shadow-sm border border-gray-100">
                <p className="text-gray-500 text-xs font-bold uppercase tracking-wider mb-1">Total Quantity Sold</p>
                <p className="text-2xl lg:text-3xl font-black text-emerald-600">{totalItemsQtySold}</p>
                <p className="text-[11px] text-gray-400 mt-1">Combined plates / units</p>
              </div>
              <div className="bg-white p-5 rounded-2xl shadow-sm border border-gray-100">
                <p className="text-gray-500 text-xs font-bold uppercase tracking-wider mb-1">Item Sales Total (Pre-Tax)</p>
                <p className="text-2xl lg:text-3xl font-black text-blue-600">₹{totalItemsRevenue.toLocaleString('en-IN')}</p>
                <p className="text-[11px] text-gray-400 mt-1">Sum of item qty × unit price</p>
              </div>
            </div>

            <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
              <div className="p-4 sm:p-5 border-b border-gray-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="relative flex-1 max-w-md">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={16} />
                  <input
                    type="text"
                    value={itemSearch}
                    onChange={(e) => setItemSearch(e.target.value)}
                    placeholder="Search dish name..."
                    className="w-full pl-9 pr-8 py-2 text-sm bg-gray-50 border border-gray-200 rounded-xl focus:outline-none focus:border-emerald-500 font-medium"
                  />
                  {itemSearch && (
                    <button
                      type="button"
                      onClick={() => setItemSearch("")}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                    >
                      <X size={14} />
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  onClick={exportItemSalesCSV}
                  className="flex items-center justify-center gap-2 bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2 rounded-xl font-bold text-xs sm:text-sm transition shadow-xs"
                >
                  <Download size={16} /> Export Item-Wise CSV
                </button>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-gray-50 text-gray-500 text-xs sm:text-sm border-b border-gray-100">
                      <th className="p-4 font-bold w-14">#</th>
                      <th className="p-4 font-bold">Dish / Item Name</th>
                      <th className="p-4 font-bold text-center">Qty Sold</th>
                      <th className="p-4 font-bold text-center">Bills</th>
                      <th className="p-4 font-bold text-right">Unit Price (₹)</th>
                      <th className="p-4 font-bold text-right">Total Sales (₹)</th>
                    </tr>
                  </thead>
                  <tbody className="text-sm">
                    {loading ? (
                      <tr><td colSpan={6} className="p-8 text-center text-gray-400">Loading item sales...</td></tr>
                    ) : filteredItemSales.length === 0 ? (
                      <tr><td colSpan={6} className="p-8 text-center text-gray-400 font-medium">No items sold in this date range.</td></tr>
                    ) : (
                      filteredItemSales.map((it, idx) => (
                        <tr key={it.name.toLowerCase()} className="border-b border-gray-50 hover:bg-gray-50 transition">
                          <td className="p-4 font-mono font-bold text-gray-400">{idx + 1}</td>
                          <td className="p-4 font-bold text-gray-900">{it.name}</td>
                          <td className="p-4 text-center">
                            <span className="inline-flex items-center justify-center px-3 py-1 rounded-full bg-emerald-100 text-emerald-800 font-black font-mono text-xs">
                              {it.qty}
                            </span>
                          </td>
                          <td className="p-4 text-center font-mono text-gray-600 font-semibold">{it.bills}</td>
                          <td className="p-4 text-right font-mono text-gray-700">₹{it.avgPrice}</td>
                          <td className="p-4 text-right font-mono font-black text-gray-900">₹{Math.round(it.revenue).toLocaleString('en-IN')}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        ) : (
          /* Z-Reports Audit Tab */
          <div>
            {/* Z-Reports KPI summary */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
              <div className="bg-white p-5 rounded-2xl shadow-sm border border-gray-100">
                <p className="text-gray-500 text-xs font-bold uppercase tracking-wider mb-1">Closed Shifts</p>
                <p className="text-2xl lg:text-3xl font-black text-gray-900">{zReports.length}</p>
                <p className="text-[11px] text-gray-400 mt-1">End-of-Day Z-Reports filed</p>
              </div>
              <div className="bg-white p-5 rounded-2xl shadow-sm border border-gray-100">
                <p className="text-gray-500 text-xs font-bold uppercase tracking-wider mb-1">Total Physical Cash</p>
                <p className="text-2xl lg:text-3xl font-black text-emerald-600">
                  ₹{zReports.reduce((s, r) => s + (Number(r.physical_cash) || 0), 0).toLocaleString('en-IN')}
                </p>
                <p className="text-[11px] text-gray-400 mt-1">Tendered cash counted</p>
              </div>
              <div className="bg-white p-5 rounded-2xl shadow-sm border border-gray-100">
                <p className="text-gray-500 text-xs font-bold uppercase tracking-wider mb-1">Balanced Shifts</p>
                <p className="text-2xl lg:text-3xl font-black text-blue-600">
                  {zReports.filter(r => (Number(r.variance) || 0) === 0).length} / {zReports.length}
                </p>
                <p className="text-[11px] text-gray-400 mt-1">Exact drawer reconciliation</p>
              </div>
              <div className="bg-white p-5 rounded-2xl shadow-sm border border-gray-100 flex flex-col justify-between">
                <div>
                  <p className="text-gray-500 text-xs font-bold uppercase tracking-wider mb-1">Net Variance</p>
                  {(() => {
                    const net = zReports.reduce((s, r) => s + (Number(r.variance) || 0), 0);
                    return (
                      <p className={`text-2xl font-black ${net === 0 ? 'text-emerald-600' : net > 0 ? 'text-blue-600' : 'text-rose-600'}`}>
                        {net === 0 ? '₹0 Balanced' : net > 0 ? `+₹${net} Overage` : `-₹${Math.abs(net)} Shortage`}
                      </p>
                    );
                  })()}
                </div>
                <button
                  onClick={fetchZReports}
                  disabled={zReportsLoading}
                  className="mt-2 flex items-center justify-center gap-1.5 text-xs font-bold text-gray-600 hover:text-gray-900 bg-gray-50 hover:bg-gray-100 border border-gray-200 py-1.5 px-3 rounded-lg transition"
                >
                  <RefreshCw size={13} className={zReportsLoading ? 'animate-spin' : ''} />
                  Refresh Z-Reports
                </button>
              </div>
            </div>

            {/* Z-Reports Table */}
            <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-gray-50 text-gray-500 text-sm border-b border-gray-100">
                      <th className="p-4 font-bold">Shift Date & Time</th>
                      <th className="p-4 font-bold">Report ID</th>
                      <th className="p-4 font-bold">Closed By</th>
                      <th className="p-4 font-bold">Bills</th>
                      <th className="p-4 font-bold">Gross Sales</th>
                      <th className="p-4 font-bold">Tenders (UPI / Cash)</th>
                      <th className="p-4 font-bold">Opening Float</th>
                      <th className="p-4 font-bold">Expected Cash</th>
                      <th className="p-4 font-bold">Counted Cash</th>
                      <th className="p-4 font-bold">Variance Status</th>
                      <th className="p-4 font-bold text-center">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="text-sm">
                    {zReportsLoading ? (
                      <tr><td colSpan={11} className="p-8 text-center text-gray-400">Loading Day Close Z-Reports...</td></tr>
                    ) : zReports.length === 0 ? (
                      <tr>
                        <td colSpan={11} className="p-12 text-center">
                          <Moon className="w-12 h-12 text-gray-300 mx-auto mb-3" />
                          <p className="text-gray-600 font-bold text-base">No Day Close Z-Reports Filed Yet</p>
                          <p className="text-gray-400 text-xs mt-1">Cashier clicks &quot;Day Close (Z-Report)&quot; at closing time to balance the drawer.</p>
                        </td>
                      </tr>
                    ) : (
                      zReports.map((r) => {
                        const closedDate = new Date(r.closed_at || Date.now());
                        const variance = Number(r.variance) || 0;
                        const isBalanced = variance === 0;
                        const isOverage = variance > 0;

                        return (
                          <tr key={r.id} className="border-b border-gray-50 hover:bg-gray-50/80 transition">
                            <td className="p-4">
                              <div className="font-bold text-gray-900">{r.date}</div>
                              <div className="text-xs text-gray-500">
                                {closedDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                              </div>
                            </td>
                            <td className="p-4 font-mono text-xs text-purple-700 font-bold">
                              #{r.id}
                            </td>
                            <td className="p-4 font-semibold text-gray-700">
                              {r.closed_by || 'Cashier Counter'}
                            </td>
                            <td className="p-4">
                              <span className="text-xs font-bold text-gray-700 bg-gray-100 px-2 py-0.5 rounded-md">
                                {r.total_bills} bills
                              </span>
                            </td>
                            <td className="p-4 font-bold text-gray-900 font-mono">
                              ₹{r.gross_sales?.toLocaleString('en-IN') || 0}
                            </td>
                            <td className="p-4 font-mono text-xs">
                              <div className="text-purple-700 font-semibold">📱 UPI: ₹{r.system_upi?.toLocaleString('en-IN') || 0}</div>
                              <div className="text-emerald-700 font-semibold">💵 Cash: ₹{r.system_cash?.toLocaleString('en-IN') || 0}</div>
                            </td>
                            <td className="p-4 font-mono text-gray-600">
                              ₹{r.opening_float?.toLocaleString('en-IN') || 0}
                            </td>
                            <td className="p-4 font-mono font-bold text-gray-800">
                              ₹{r.expected_cash?.toLocaleString('en-IN') || 0}
                            </td>
                            <td className="p-4 font-mono font-bold text-gray-900 text-base">
                              ₹{r.physical_cash?.toLocaleString('en-IN') || 0}
                            </td>
                            <td className="p-4">
                              {isBalanced ? (
                                <span className="inline-flex items-center gap-1 bg-emerald-100 text-emerald-800 font-black text-xs px-2.5 py-1 rounded-full">
                                  <CheckCircle2 size={13} /> BALANCED (₹0)
                                </span>
                              ) : isOverage ? (
                                <span className="inline-flex items-center gap-1 bg-blue-100 text-blue-800 font-black text-xs px-2.5 py-1 rounded-full">
                                  <AlertTriangle size={13} /> +₹{variance} OVERAGE
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 bg-rose-100 text-rose-800 font-black text-xs px-2.5 py-1 rounded-full">
                                  <AlertTriangle size={13} /> -₹{Math.abs(variance)} SHORTAGE
                                </span>
                              )}
                            </td>
                            <td className="p-4 text-center">
                              <div className="flex items-center justify-center gap-2">
                                <button
                                  onClick={() => printZReport(r)}
                                  title="Reprint 80mm Thermal Z-Report Slip"
                                  className="flex items-center gap-1 bg-purple-50 hover:bg-purple-100 text-purple-700 border border-purple-200 px-2.5 py-1 rounded-lg text-xs font-bold transition"
                                >
                                  <Printer size={13} />
                                  Slip
                                </button>
                                <button
                                  onClick={() => setSelectedZReportModal(r)}
                                  title="View Full Shift Breakdown"
                                  className="flex items-center gap-1 bg-gray-50 hover:bg-gray-100 text-gray-700 border border-gray-200 px-2.5 py-1 rounded-lg text-xs font-bold transition"
                                >
                                  <FileText size={13} />
                                  Details
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* Detailed Z-Report Modal */}
        {selectedZReportModal && (
          <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
            <div className="bg-white rounded-2xl shadow-2xl max-w-lg w-full max-h-[90vh] flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-150">
              {/* Modal Header */}
              <div className="bg-gray-900 text-white p-5 flex items-center justify-between">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="bg-purple-600 text-[10px] font-black px-2 py-0.5 rounded tracking-wider uppercase">
                      Z-Report Audit
                    </span>
                    <span className="text-gray-400 font-mono text-xs">#{selectedZReportModal.id}</span>
                  </div>
                  <h2 className="text-lg font-bold text-white mt-1">
                    Shift Close: {selectedZReportModal.date}
                  </h2>
                  <p className="text-xs text-gray-400">
                    Closed by {selectedZReportModal.closed_by || 'Cashier Counter'} • {new Date(selectedZReportModal.closed_at || Date.now()).toLocaleTimeString()}
                  </p>
                </div>
                <button
                  onClick={() => setSelectedZReportModal(null)}
                  className="text-gray-400 hover:text-white p-1 rounded-lg hover:bg-gray-800 transition"
                >
                  <X size={20} />
                </button>
              </div>

              {/* Modal Body */}
              <div className="p-6 overflow-y-auto space-y-5 text-sm">
                {/* Status Alert Banner */}
                <div className={`p-4 rounded-xl border flex items-center justify-between ${
                  Number(selectedZReportModal.variance) === 0
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    : Number(selectedZReportModal.variance) > 0
                    ? 'bg-blue-50 border-blue-200 text-blue-900'
                    : 'bg-rose-50 border-rose-200 text-rose-900'
                }`}>
                  <div>
                    <p className="text-xs font-bold uppercase tracking-wider">Drawer Status</p>
                    <p className="text-lg font-black mt-0.5">
                      {Number(selectedZReportModal.variance) === 0
                        ? 'BALANCED (Exact Match)'
                        : Number(selectedZReportModal.variance) > 0
                        ? `OVERAGE (+₹${selectedZReportModal.variance})`
                        : `SHORTAGE (-₹${Math.abs(Number(selectedZReportModal.variance))})`}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-xs opacity-75">Physical vs Expected</p>
                    <p className="font-mono font-bold text-base">
                      ₹{selectedZReportModal.physical_cash} / ₹{selectedZReportModal.expected_cash}
                    </p>
                  </div>
                </div>

                {/* Sales & Tenders Matrix */}
                <div className="bg-gray-50 p-4 rounded-xl space-y-2 border border-gray-100">
                  <p className="text-xs font-bold text-gray-500 uppercase tracking-wider mb-2">Shift Sales & Tenders</p>
                  <div className="flex justify-between">
                    <span className="text-gray-600">Total Settled Invoices:</span>
                    <span className="font-bold text-gray-900">{selectedZReportModal.total_bills}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-gray-600">Net Food Sales:</span>
                    <span className="font-mono font-bold text-gray-900">₹{selectedZReportModal.net_sales}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-gray-600">GST Collected (5%):</span>
                    <span className="font-mono text-gray-700">₹{selectedZReportModal.total_tax}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-gray-600">Service Charge (5%):</span>
                    <span className="font-mono text-gray-700">₹{selectedZReportModal.service_charge || 0}</span>
                  </div>
                  <div className="border-t border-gray-200 pt-2 flex justify-between font-black text-gray-900">
                    <span>Gross Sales:</span>
                    <span className="font-mono text-emerald-700">₹{selectedZReportModal.gross_sales}</span>
                  </div>
                  <div className="flex justify-between text-xs text-purple-700 pt-1">
                    <span>📱 Digital UPI:</span>
                    <span className="font-mono font-bold">₹{selectedZReportModal.system_upi}</span>
                  </div>
                  <div className="flex justify-between text-xs text-emerald-700">
                    <span>💵 Drawer Cash:</span>
                    <span className="font-mono font-bold">₹{selectedZReportModal.system_cash}</span>
                  </div>
                </div>

                {/* Cash Reconciliation Formula */}
                <div className="bg-purple-50/60 p-4 rounded-xl border border-purple-100 space-y-2 font-mono text-xs">
                  <p className="text-[11px] font-sans font-bold text-purple-900 uppercase tracking-wider mb-2">
                    Drawer Equation Breakdown
                  </p>
                  <div className="flex justify-between text-gray-700">
                    <span>Opening Float:</span>
                    <span className="font-bold">₹{selectedZReportModal.opening_float}</span>
                  </div>
                  <div className="flex justify-between text-emerald-700">
                    <span>(+) System Cash Sales:</span>
                    <span className="font-bold">+₹{selectedZReportModal.system_cash}</span>
                  </div>
                  <div className="flex justify-between text-rose-700">
                    <span>(-) Cash Drops / Petty:</span>
                    <span className="font-bold">-₹{selectedZReportModal.cash_drops || 0}</span>
                  </div>
                  <div className="border-t border-purple-200 pt-1.5 flex justify-between font-bold text-purple-900">
                    <span>(=) Expected Total:</span>
                    <span>₹{selectedZReportModal.expected_cash}</span>
                  </div>
                  <div className="flex justify-between font-black text-gray-900 text-sm pt-1">
                    <span>Physical Cash Counted:</span>
                    <span>₹{selectedZReportModal.physical_cash}</span>
                  </div>
                </div>

                {/* Denomination Breakdown (if provided) */}
                {selectedZReportModal.denominations && Object.keys(selectedZReportModal.denominations).some(k => Number(selectedZReportModal.denominations[k]) > 0) && (
                  <div>
                    <p className="text-xs font-bold text-gray-500 uppercase tracking-wider mb-2">Counted Denominations</p>
                    <div className="grid grid-cols-4 gap-2 text-center text-xs">
                      {Object.entries(selectedZReportModal.denominations).map(([denom, count]) => {
                        const countNum = Number(count) || 0;
                        if (countNum <= 0) return null;
                        const dVal = denom === 'coins' ? 1 : Number(denom);
                        return (
                          <div key={denom} className="bg-gray-50 border border-gray-200 rounded-lg p-2">
                            <span className="text-[10px] text-gray-400 font-bold block uppercase">{denom === 'coins' ? 'Coins' : `₹${denom}`}</span>
                            <span className="font-mono font-bold text-gray-900">×{countNum}</span>
                            <span className="text-[10px] text-gray-500 block font-mono">₹{countNum * dVal}</span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {collectionOpen && (
                  <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4">
                    <div className="bg-white rounded-3xl shadow-2xl max-w-4xl w-full max-h-[92vh] flex flex-col overflow-hidden">
                      <div className="p-5 bg-gray-900 text-white flex items-center justify-between">
                        <div>
                          <h2 className="text-xl font-black">Daily Collection / Day End</h2>
                          <p className="text-xs text-gray-300 mt-1">
                            {BRAND.name} • {collectionData?.date || new Date().toLocaleDateString('en-IN')}
                          </p>
                          {collectionData?.businessWindow && (
                            <p className="text-[11px] text-amber-300 mt-1 font-semibold">
                              Business day: {formatBusinessWindow()}
                            </p>
                          )}
                          <div className="mt-3 flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => setManualEntryMode(false)}
                              className={`px-3 py-1.5 rounded-lg text-xs font-bold ${
                                !manualEntryMode ? 'bg-white text-gray-900' : 'bg-white/10 text-white'
                              }`}
                            >
                              Use System Totals
                            </button>
                            <button
                              type="button"
                              onClick={() => setManualEntryMode(true)}
                              className={`px-3 py-1.5 rounded-lg text-xs font-bold ${
                                manualEntryMode ? 'bg-amber-400 text-gray-900' : 'bg-white/10 text-white'
                              }`}
                            >
                              Manual Entry
                            </button>
                          </div>
                        </div>
                        <button onClick={() => setCollectionOpen(false)} className="p-2 hover:bg-white/10 rounded-xl">
                          <X size={20} />
                        </button>
                      </div>

                      {collectionLoading ? (
                        <div className="p-12 text-center text-gray-500">Loading daily collection...</div>
                      ) : (
                        <div className="p-5 overflow-y-auto space-y-5">
                          {(() => {
                            const stats = collectionData?.liveStats || {
                              systemCash: 0, systemUpi: 0, systemOther: 0, grossSales: 0,
                              totalBills: 0, orderSummary: null, paymentDetails: null,
                            };
                            const expected = previousDayBalance + manualCashSales + cashTopUp -
                              cashExpense - cashWithdrawal - cashSalesReturn;
                            const variance = physicalCash - expected;

                            return (
                              <>
                                <div className="bg-white border border-gray-200 p-4 rounded-2xl space-y-3">
                                  <div>
                                    <h3 className="font-black text-gray-900">Manual Sales & Tender Amounts</h3>
                                    <p className="text-xs text-gray-500">
                                      System totals are pre-filled. Edit any amount manually before submitting.
                                    </p>
                                  </div>
                                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                                    {[
                                      ['Gross Sales', manualGrossSales, setManualGrossSales, true],
                                      ['Net Sales', manualNetSales, setManualNetSales, true],
                                      ['GST / Tax', manualTax, setManualTax, true],
                                      ['Service Charge', manualServiceCharge, setManualServiceCharge, true],
                                      ['Total Bills', manualTotalBills, setManualTotalBills, false],
                                      ['Cash Sales', manualCashSales, setManualCashSales, true],
                                      ['UPI / Card', manualUpiCard, setManualUpiCard, true],
                                      ['Other Tender', manualOtherTender, setManualOtherTender, true],
                                    ].map(([label, value, setter, currency]: any) => (
                                      <label key={label} className="text-xs font-bold text-gray-700">
                                        {label}
                                        <div className="relative mt-1">
                                          {currency && <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400">₹</span>}
                                          <input
                                            type="number"
                                            min="0"
                                            step={currency ? "0.01" : "1"}
                                            value={value}
                                            onChange={e => setter(Number(e.target.value) || 0)}
                                            disabled={!manualEntryMode}
                                            className={`w-full ${currency ? 'pl-7' : 'pl-3'} pr-3 py-2.5 border border-gray-300 rounded-xl font-mono font-bold disabled:bg-gray-100 disabled:text-gray-500`}
                                          />
                                        </div>
                                      </label>
                                    ))}
                                  </div>
                                </div>

                                <div className="bg-[#FAF8F5] border border-[#E8E1D5] p-4 rounded-2xl space-y-4">
                                  <div>
                                    <h3 className="font-black text-gray-900">Cash Balance Calculation</h3>
                                    <p className="text-xs text-gray-500">Enter every cash movement for this business day.</p>
                                  </div>
                                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                                    {[
                                      ['Previous Day Balance', previousDayBalance, setPreviousDayBalance],
                                      ['Total Cash Expense', cashExpense, setCashExpense],
                                      ['Total Cash Withdrawal', cashWithdrawal, setCashWithdrawal],
                                      ['Total Cash Top-Up', cashTopUp, setCashTopUp],
                                      ['Total Cash Sales Return', cashSalesReturn, setCashSalesReturn],
                                      ['Final Card / UPI Total', finalCardTotal, setFinalCardTotal],
                                    ].map(([label, value, setter]: any) => (
                                      <label key={label} className="text-xs font-bold text-gray-700">
                                        {label}
                                        <div className="relative mt-1">
                                          <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400">₹</span>
                                          <input
                                            type="number"
                                            min="0"
                                            value={value}
                                            onChange={e => setter(Number(e.target.value) || 0)}
                                            disabled={!manualEntryMode}
                                            className="w-full pl-7 pr-3 py-2.5 border border-gray-300 rounded-xl font-mono font-bold disabled:bg-gray-100"
                                          />
                                        </div>
                                      </label>
                                    ))}
                                  </div>

                                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                    <div className="p-4 bg-white border border-amber-300 rounded-xl">
                                      <div className="text-xs font-bold text-amber-900 uppercase">Final Cash Balance</div>
                                      <div className="text-2xl font-black font-mono text-amber-950">₹{expected}</div>
                                    </div>
                                    <label className="p-4 bg-white border border-gray-300 rounded-xl text-xs font-bold text-gray-700">
                                      Physical Cash Counted
                                      <input
                                        type="number"
                                        min="0"
                                        value={physicalCash}
                                        onChange={e => setPhysicalCash(Number(e.target.value) || 0)}
                                        disabled={!manualEntryMode}
                                        className="mt-2 w-full px-3 py-2 border border-gray-300 rounded-xl text-xl font-black font-mono disabled:bg-gray-100"
                                      />
                                    </label>
                                  </div>

                                  <div className={`p-3 rounded-xl font-bold text-sm ${
                                    variance === 0 ? 'bg-emerald-100 text-emerald-900'
                                      : variance > 0 ? 'bg-blue-100 text-blue-900'
                                        : 'bg-rose-100 text-rose-900'
                                  }`}>
                                    {variance === 0 ? 'Drawer Balanced' : variance > 0 ? `Cash Overage +₹${variance}` : `Cash Shortage -₹${Math.abs(variance)}`}
                                  </div>
                                </div>

                                {stats.orderSummary && (
                                  <div className="bg-white border border-gray-200 p-4 rounded-2xl">
                                    <h3 className="font-black text-gray-900 mb-3">Day End Summary</h3>
                                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                                      {[
                                        ['Success Orders', stats.orderSummary.success],
                                        ['Cancelled Orders', stats.orderSummary.cancelled],
                                        ['Complimentary Orders', stats.orderSummary.complimentary],
                                        ['Sales Return Orders', stats.orderSummary.sales_return],
                                        ['Online Orders', stats.orderSummary.online],
                                        ['Advance Invoice', stats.orderSummary.advance_invoice],
                                        ['Advance Memo', stats.orderSummary.advance_memo],
                                      ].map(([label, value]: any) => (
                                        <div key={label} className="p-3 bg-gray-50 border border-gray-200 rounded-xl">
                                          <div className="text-[10px] uppercase font-bold text-gray-500">{label}</div>
                                          <div className="text-lg font-black font-mono">₹{value.amount}</div>
                                          <div className="text-[10px] text-gray-500">{value.count} orders</div>
                                        </div>
                                      ))}
                                      <div className="p-3 bg-purple-50 border border-purple-200 rounded-xl">
                                        <div className="text-[10px] uppercase font-bold text-purple-700">Payment Details</div>
                                        <div className="text-xs font-bold">Cash ₹{stats.paymentDetails?.cash || 0}</div>
                                        <div className="text-xs font-bold">UPI ₹{stats.paymentDetails?.upi || 0}</div>
                                        <div className="text-xs font-bold">Other ₹{stats.paymentDetails?.other || 0}</div>
                                      </div>
                                    </div>
                                  </div>
                                )}

                                <label className="block text-xs font-bold text-gray-700">
                                  Shift Notes
                                  <input
                                    value={collectionNotes}
                                    onChange={e => setCollectionNotes(e.target.value)}
                                    placeholder="Optional remarks..."
                                    className="mt-1 w-full px-3 py-2.5 border border-gray-300 rounded-xl"
                                  />
                                </label>
                              </>
                            );
                          })()}
                        </div>
                      )}

                      <div className="p-4 border-t border-gray-100 flex justify-end gap-2">
                        <button onClick={() => setCollectionOpen(false)} className="px-4 py-2 rounded-xl border border-gray-300 text-gray-700 font-bold">
                          Cancel
                        </button>
                        <button
                          onClick={saveDailyCollection}
                          disabled={collectionSaving || collectionLoading}
                          className="px-5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold disabled:opacity-50"
                        >
                          {collectionSaving ? 'Saving...' : 'Submit Daily Collection'}
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {/* Notes */}
                {selectedZReportModal.notes && (
                  <div className="bg-amber-50 border border-amber-200 p-3 rounded-xl text-xs text-amber-900">
                    <span className="font-bold uppercase tracking-wider block text-[10px] text-amber-700 mb-1">Cashier Notes:</span>
                    {selectedZReportModal.notes}
                  </div>
                )}
              </div>

              {/* Modal Footer */}
              <div className="p-4 bg-gray-50 border-t border-gray-100 flex items-center justify-between">
                <button
                  onClick={() => printZReport(selectedZReportModal)}
                  className="flex items-center gap-2 bg-purple-600 hover:bg-purple-700 text-white px-4 py-2 rounded-xl text-xs font-bold transition shadow-sm"
                >
                  <Printer size={15} />
                  Print 80mm Z-Report Slip
                </button>
                <button
                  onClick={() => setSelectedZReportModal(null)}
                  className="px-4 py-2 bg-white border border-gray-200 hover:bg-gray-100 text-gray-700 rounded-xl text-xs font-bold transition"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        )}
        
      </div>
    </div>
  );
}
