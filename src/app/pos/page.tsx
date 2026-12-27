"use client";

import { BRAND } from "@/lib/brand";
import { useBilling } from "@/lib/useBilling";
import { acAmount } from "@/lib/billing";
import { currentBusinessDayStart } from "@/lib/businessDay";
import ApprovalRequests from "@/components/common/ApprovalRequests";
import { usePayment } from "@/lib/usePayment";
import { payQrImage, isStaticQr } from "@/lib/payment";
import { editOrderItem } from "@/lib/orderEdit";
import { reconcile, setPendingStatus, setPendingRemoved, clearPending } from "@/lib/pendingOps";
import {
  newKey,
  isNetworkError,
  enqueueOfflineOrder,
  enqueueOfflineSettle,
  flushOfflineOps,
  getOfflineOps,
  onOfflineOpsChange,
  pendingOfflineCount,
} from "@/lib/offlineQueue";
import React, { useState, useEffect, useRef } from "react";
import { useLive } from "@/lib/useLive";
import { 
  Receipt, ChefHat, Search, Plus, Minus, X, Check, Clock, 
  RotateCcw, Printer, Send, Smartphone, DollarSign, Split, 
  Layers, Users, Bell, BellOff, RefreshCw, ChevronRight, 
  Sparkles, ArrowLeft, CheckCircle2, ShieldCheck, Utensils, 
  ShoppingBag, Bike, Coffee, Flame, AlertCircle, FileText,
  Lock, KeyRound, Shield, ExternalLink, Settings, Eye, Pencil
} from "lucide-react";
import toast from "react-hot-toast";
import { DEFAULT_MENU_ITEMS } from "@/lib/defaultMenu";
import { TableSection, DEFAULT_TABLE_SECTIONS, compareTableCodes, extractAllTableNumbers, formatPosTableLabel, getSectionNameForTable, normalizeTableCodeForSection } from "@/lib/tableConfig";
import { openWhatsApp, formatBillWhatsAppMessage } from "@/lib/whatsapp";
import StationSecurityGuard, { lockCurrentStation } from "@/components/common/StationSecurityGuard";
import PrinterSettingsModal from "@/components/common/PrinterSettingsModal";
import {
  clearPosKotIntent,
  dispatchKitchenKotPrint,
  hasPosKotIntent,
  markKotPrintSkipped,
  printFinalCustomerBill,
  registerPosKotIntent,
  shouldAttemptKotPrint,
  shouldRetryKotPrint,
} from "@/lib/printerService";
import { generateShortCode } from "@/lib/menuSource";
import { getMenuNameChoices } from "@/lib/menuNameChoices";

const DEFAULT_CAPTAINS = [
  "Cashier Counter",
  "Rahul (Lead Captain)",
  "Manoj (Captain)",
  "Vikram (Captain)",
  "Suresh (Captain)"
];

function escapeHtml(str: any): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function getSettledOrderFinancials(ord: any) {
  if (ord?.isDuePaymentEvent) {
    const amt = Math.round(Number(ord.paidAmount || 0));
    return {
      payMode: ord.payMode || "CASH",
      settledTime: ord.settledTime || ord.created_at,
      subtotal: amt,
      discount: 0,
      netSubtotal: amt,
      gst: 0,
      serviceCharge: 0,
      acCharge: 0,
      grandTotal: amt,
      splitCash: undefined,
      splitUpi: undefined,
      invoiceNo: ord.invoiceNo,
      billSessionId: ord.billSessionId,
    };
  }

  let itArr: any[] = [];
  try {
    itArr = typeof ord.items === 'string' ? JSON.parse(ord.items) : ord.items;
  } catch {}
  if (!Array.isArray(itArr)) itArr = [];

  const sInfo = itArr.find((i: any) => i && i.id === 'SETTLEMENT_INFO');
  const pObj = itArr.find((i: any) => i && i.id === 'PAYMENT_METHOD');

  let payMode = "CASH";
  if (sInfo?.payment_method) payMode = sInfo.payment_method;
  else if (pObj?.method) payMode = pObj.method;
  else if (JSON.stringify(ord.items).includes("UPI")) payMode = "UPI";

  let settledTime = ord.created_at;
  if (sInfo?.settled_at) settledTime = sInfo.settled_at;

  const rawSubtotal = sInfo?.subtotal !== undefined ? Number(sInfo.subtotal) : Number(ord.total_amount || 0);
  const discount = sInfo?.discount !== undefined ? Number(sInfo.discount) : 0;
  const netSubtotal = Math.max(0, rawSubtotal - discount);

  let grandTotal = sInfo?.grand_total !== undefined ? Number(sInfo.grand_total) : 0;
  let gst = sInfo?.gst !== undefined ? Number(sInfo.gst) : 0;
  let serviceCharge = sInfo?.service_charge !== undefined ? Number(sInfo.service_charge) : 0;

  if (!grandTotal) {
    gst = Math.round(netSubtotal * 0.05);
    serviceCharge = Math.round(netSubtotal * 0.05);
    grandTotal = netSubtotal + gst + serviceCharge;
  }

  return {
    payMode,
    settledTime,
    subtotal: rawSubtotal,
    discount,
    netSubtotal,
    gst,
    serviceCharge,
    acCharge: Number(sInfo?.ac_charge ?? 0),
    grandTotal,
    splitCash: sInfo?.split_cash,
    splitUpi: sInfo?.split_upi,
    invoiceNo: sInfo?.invoice_no,
    billSessionId: sInfo?.bill_session_id,
  };
}

export default function PetpoojaPOSPage() {
  const pay = usePayment();
  const billing = useBilling();
  const [applyAc, setApplyAc] = useState<boolean>(true);
  // Navigation View: 'tables' (Floor Plan), 'quick_bill' (Takeaway/Delivery), 'live_kots' (Kitchen Monitor), 'register' (Settled Bills)
  const [activeView, setActiveView] = useState<'tables' | 'quick_bill' | 'live_kots' | 'register'>('tables');
  
  // Floor & Filter state
  const [sections, setSections] = useState<TableSection[]>(DEFAULT_TABLE_SECTIONS);
  const [selectedSection, setSelectedSection] = useState<string>("ALL");
  const [statusFilter, setStatusFilter] = useState<"ALL" | "FREE" | "OCCUPIED" | "BILLING">("ALL");

  // Mobile Sub-View in Punching Mode: 'menu' (Dish Explorer) or 'cart' (KOT & Bill Docket)
  const [mobilePunchView, setMobilePunchView] = useState<'menu' | 'cart'>('menu');
  const [isPunching, setIsPunching] = useState(false);

  // Orders Data
  const [orders, setOrders] = useState<any[]>([]);
  const [settledOrders, setSettledOrders] = useState<any[]>([]);
  const [menuItems, setMenuItems] = useState<any[]>(
    BRAND.useSampleMenu
      ? DEFAULT_MENU_ITEMS.map((item: any) => ({
          ...item,
          short_code: item.short_code || generateShortCode(item.name),
        }))
      : []
  );
  const [loading, setLoading] = useState(true);
  const [isOnline, setIsOnline] = useState(true);
  const [pendingSyncCount, setPendingSyncCount] = useState(0);
  const [isSyncingOffline, setIsSyncingOffline] = useState(false);

  // Digital Clock
  const [currentTime, setCurrentTime] = useState<string>("");

  // Audio Alerts (Default ON for live restaurant floor)
  const [audioEnabled, setAudioEnabled] = useState(true);
  const audioEnabledRef = useRef(true);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  // Selected Active Punching Context
  const [selectedTable, setSelectedTable] = useState<string | null>(null);
  const [quickViewTable, setQuickViewTable] = useState<string | null>(null);
  const [moveTableModal, setMoveTableModal] = useState<{ isOpen: boolean; from: string; to: string }>({ isOpen: false, from: "", to: "" });
  const [captainsList, setCaptainsList] = useState<string[]>(DEFAULT_CAPTAINS);
  const [selectedCaptain, setSelectedCaptain] = useState<string>(DEFAULT_CAPTAINS[0]);
  const [guestPax, setGuestPax] = useState<number>(2);
  const [customerName, setCustomerName] = useState<string>("");
  const [customerPhone, setCustomerPhone] = useState<string>("");

  // Punching Cart: { [itemId]: { item, qty, note } }
  const roundQty = (n: number) => Math.round(n * 1000) / 1000;
  const roundMoney = (n: number) => Math.round(n * 100) / 100;
  const [cart, setCart] = useState<{ [id: string]: { item: any; qty: number; note?: string } }>({});
  const [qtyDrafts, setQtyDrafts] = useState<Record<string, string>>({});
  const resetCart = () => {
    setCart({});
    setQtyDrafts({});
  };
  const [menuNameSelections, setMenuNameSelections] = useState<Record<string, string>>({});
  const [cookingNotes, setCookingNotes] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const searchInputRef = useRef<HTMLInputElement>(null);
  const menuCardRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const [highlightedMenuIndex, setHighlightedMenuIndex] = useState<number | null>(null);
  const [activeCategory, setActiveCategory] = useState("ALL");
  const [vegFilter, setVegFilter] = useState<"ALL" | "VEG" | "NON_VEG">("ALL");

  // Financial Adjustment State
  const [discountPercent, setDiscountPercent] = useState<number>(0);
  const [customDiscountAmt, setCustomDiscountAmt] = useState<number>(0);
  const [discountMode, setDiscountMode] = useState<"percent" | "flat">("percent");
  const [discountReason, setDiscountReason] = useState<string>("Owner Comp");
  const [applyServiceCharge, setApplyServiceCharge] = useState<boolean>(false);

  // Modals
  const [isShiftModalOpen, setIsShiftModalOpen] = useState(false);
  const [isTablePickerOpen, setIsTablePickerOpen] = useState(false);
  const [isPrinterModalOpen, setIsPrinterModalOpen] = useState(false);
  const [targetShiftTable, setTargetShiftTable] = useState("");

  const [waModal, setWaModal] = useState<{
    isOpen: boolean;
    data: any;
    paymentMethod: 'CASH' | 'UPI' | 'SPLIT' | 'DUE' | null;
  }>({ isOpen: false, data: null, paymentMethod: null });
  const [waPhone, setWaPhone] = useState('');
  const [cashTendered, setCashTendered] = useState<number>(0);
  const [splitCashAmt, setSplitCashAmt] = useState<number>(0);
  const [dueModal, setDueModal] = useState<{
    isOpen: boolean;
    data: any;
  }>({ isOpen: false, data: null });
  const [dueName, setDueName] = useState("");
  const [duePhone, setDuePhone] = useState("");
  const [duePaidAmount, setDuePaidAmount] = useState("0");
  const [editBillModal, setEditBillModal] = useState<{
    isOpen: boolean;
    ord: any | null;
    items: Array<{ id: string; name: string; price: number; qty: number; ignore_discount?: boolean }>;
    discount: number;
    acCharge: boolean;
    serviceCharge: boolean;
    paymentMethod: 'CASH' | 'UPI' | 'SWIGGY' | 'ZOMATO' | 'SPLIT';
    splitCash: number;
    duePaidAmount?: number;
    search: string;
    saving: boolean;
  }>({
    isOpen: false,
    ord: null,
    items: [],
    discount: 0,
    acCharge: false,
    serviceCharge: false,
    paymentMethod: 'CASH',
    splitCash: 0,
    search: '',
    saving: false,
  });

  // Tracks pending qty/cancel modifications per table for manual MODIFIED/UPDATED KOT printing
  const [pendingKotMods, setPendingKotMods] = useState<
    Record<
      string,
      {
        orderNumber: string | number;
        changes: Record<string, { name: string; price: number; oldQty: number; newQty: number; note?: string }>;
      }
    >
  >({});

  // Manager PIN Security Modal for Admin Back-Office
  const [isAdminPinModalOpen, setIsAdminPinModalOpen] = useState(false);
  const [adminPinInput, setAdminPinInput] = useState("");
  const [adminPinError, setAdminPinError] = useState("");

  // Online & Delivery Channels (Takeaway / Swiggy / Zomato)
  const [isDeliveryChannelModalOpen, setIsDeliveryChannelModalOpen] = useState(false);
  const [selectedChannel, setSelectedChannel] = useState<'TAKEAWAY' | 'SWIGGY' | 'ZOMATO'>('TAKEAWAY');
  const [onlineOrderId, setOnlineOrderId] = useState("");
  const [deliveryRiderName, setDeliveryRiderName] = useState("");

  const handleVerifyAdminPin = (inputPin?: string) => {
    // Direct redirect to secure Owner Backoffice Portal
    toast.success("Redirecting to Owner Portal...", { icon: "🔐" });
    setIsAdminPinModalOpen(false);
    setAdminPinInput("");
    setAdminPinError("");
    window.location.href = "/admin/dashboard";
  };

  const handleStartDeliveryOrder = (channelOverride?: 'TAKEAWAY' | 'SWIGGY' | 'ZOMATO', customId?: string) => {
    const channel = channelOverride || selectedChannel;
    const prefix = channel === 'SWIGGY' ? 'Swiggy' : channel === 'ZOMATO' ? 'Zomato' : 'Takeaway';
    const cleanId = (customId ?? onlineOrderId).trim();
    const rand = Math.floor(100 + Math.random() * 900);
    const token = cleanId ? `#${cleanId}` : String(rand);
    const tableId = `${prefix}-${token}`;

    setSelectedTable(tableId);
    if (deliveryRiderName.trim()) {
      setCustomerName(deliveryRiderName.trim());
    } else {
      setCustomerName(channel === 'SWIGGY' ? 'Swiggy Order' : channel === 'ZOMATO' ? 'Zomato Order' : 'Direct Parcel');
    }
    setActiveView('quick_bill');
    setMobilePunchView('menu');
    resetCart();
    setIsDeliveryChannelModalOpen(false);
    setOnlineOrderId("");
    setDeliveryRiderName("");
    toast.success(`Started ${prefix} Order ${token}`, { 
      icon: channel === 'SWIGGY' ? '🟠' : channel === 'ZOMATO' ? '🔴' : '🥡' 
    });
  };

  // Clock Update
  useEffect(() => {
    const updateTime = () => {
      const now = new Date();
      setCurrentTime(now.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true }));
    };
    updateTime();
    const timer = setInterval(updateTime, 1000);
    return () => clearInterval(timer);
  }, []);

  // Sync Audio ref & persistent preference
  useEffect(() => {
    const saved = typeof window !== 'undefined' ? localStorage.getItem('wb_pos_audio_enabled') : null;
    if (saved !== null) {
      setAudioEnabled(saved === 'true');
    }
  }, []);

  useEffect(() => {
    audioEnabledRef.current = audioEnabled;
  }, [audioEnabled]);

  // Auto-unlock browser audio context on first screen interaction
  useEffect(() => {
    const unlock = () => {
      if (audioRef.current && audioEnabledRef.current) {
        audioRef.current.play().then(() => {
          audioRef.current?.pause();
          if (audioRef.current) audioRef.current.currentTime = 0;
        }).catch(() => {});
      }
      window.removeEventListener('click', unlock);
      window.removeEventListener('touchstart', unlock);
    };
    window.addEventListener('click', unlock);
    window.addEventListener('touchstart', unlock);
    return () => {
      window.removeEventListener('click', unlock);
      window.removeEventListener('touchstart', unlock);
    };
  }, []);

  // Register Service Worker, hydrate offline caches, and track online/sync status
  useEffect(() => {
    if (typeof window === 'undefined') return;

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    }

    // Hydrate cached menu, sections, captains, and orders immediately for instant offline startup
    try {
      const cachedMenu = JSON.parse(localStorage.getItem('wb_pos_cache_menu') || 'null');
      if (Array.isArray(cachedMenu) && cachedMenu.length > 0) setMenuItems(cachedMenu);
    } catch {}
    try {
      const cachedSections = JSON.parse(localStorage.getItem('wb_pos_cache_sections') || 'null');
      if (Array.isArray(cachedSections) && cachedSections.length > 0) setSections(cachedSections);
    } catch {}
    try {
      const cachedCaptains = JSON.parse(localStorage.getItem('wb_pos_cache_captains') || 'null');
      if (Array.isArray(cachedCaptains) && cachedCaptains.length > 0) setCaptainsList(cachedCaptains);
    } catch {}
    try {
      const cachedOrders = JSON.parse(localStorage.getItem('wb_pos_cache_orders') || 'null');
      if (Array.isArray(cachedOrders) && cachedOrders.length > 0) setOrders(cachedOrders);
    } catch {}
    try {
      const cachedSettled = JSON.parse(localStorage.getItem('wb_pos_cache_settled') || 'null');
      if (Array.isArray(cachedSettled) && cachedSettled.length > 0) setSettledOrders(cachedSettled);
    } catch {}

    setIsOnline(navigator.onLine);
    setPendingSyncCount(pendingOfflineCount());

    const runSync = async () => {
      if (!navigator.onLine) return;
      if (pendingOfflineCount() === 0) return;
      setIsSyncingOffline(true);
      try {
        const sent = await flushOfflineOps();
        if (sent > 0) {
          toast.success(`Synced ${sent} offline operation(s) to server!`, { icon: "☁️" });
          fetchOrders();
          fetchSettledOrders();
        }
      } finally {
        setIsSyncingOffline(false);
        setPendingSyncCount(pendingOfflineCount());
      }
    };

    const handleOnline = () => {
      setIsOnline(true);
      void runSync();
    };
    const handleOffline = () => {
      setIsOnline(false);
    };

    const unsubOps = onOfflineOpsChange(() => setPendingSyncCount(pendingOfflineCount()));
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    if (navigator.onLine && pendingOfflineCount() > 0) {
      void runSync();
    }

    const syncInterval = setInterval(() => {
      if (navigator.onLine && pendingOfflineCount() > 0) {
        void runSync();
      }
    }, 10000);

    return () => {
      unsubOps();
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      clearInterval(syncInterval);
    };
  }, []);

  // Load orders, menu & dynamic captains
  useEffect(() => {
    fetchOrders();
    fetchSettledOrders();
    fetchMenu();

    // 2.5-second resilient polling + wake sync so billing desk live table statuses sync immediately
    const pollInterval = setInterval(() => {
      if (!document.hidden) fetchOrders();
    }, 2500);
    const settledInterval = setInterval(() => { if (!document.hidden) fetchSettledOrders(); }, 30000);
    const handleWakeSync = () => {
      if (!document.hidden) fetchOrders();
    };
    window.addEventListener("focus", handleWakeSync);
    document.addEventListener("visibilitychange", handleWakeSync);

    // Fetch dynamic captains roster from admin API
    fetch("/api/admin/captains")
      .then(res => res.json())
      .then(data => {
        if (data.success && Array.isArray(data.captains) && data.captains.length > 0) {
          const list = ["Cashier Counter", ...data.captains.filter((c: string) => c !== "Cashier Counter")];
          setCaptainsList(list);
          try { localStorage.setItem('wb_pos_cache_captains', JSON.stringify(list)); } catch {}
        }
      })
      .catch(() => {});

    // Fetch dynamic tables & floor sections
    fetch("/api/admin/tables")
      .then(res => res.json())
      .then(data => {
        if (data.success && Array.isArray(data.sections) && data.sections.length > 0) {
          setSections(data.sections);
          try { localStorage.setItem('wb_pos_cache_sections', JSON.stringify(data.sections)); } catch {}
        }
      })
      .catch(() => {});

    return () => {
      clearInterval(pollInterval);
      clearInterval(settledInterval);
      window.removeEventListener("focus", handleWakeSync);
      document.removeEventListener("visibilitychange", handleWakeSync);
    };
  }, []);

  const billingSeenRef = React.useRef<Set<string> | null>(null);
  const kotSeenRef = React.useRef<Set<string> | null>(null);

  const printIncomingOrderKot = (order: any) => {
    let items: any[] = [];
    try {
      items = typeof order.items === "string" ? JSON.parse(order.items) : order.items;
    } catch {}
    if (!Array.isArray(items)) items = [];

    const notes = items
      .filter((item: any) => item?.id === "NOTE")
      .map((item: any) => String(item.name || ""))
      .filter(Boolean)
      .join(" | ");
    const foodItems = items
      .filter((item: any) => item && !["NOTE", "SETTLEMENT_INFO", "PAYMENT_METHOD", "CUSTOMER_INFO"].includes(item.id))
      .map((item: any) => ({
        name: String(item.name || "Dish"),
        qty: Number(item.qty || 1),
        price: Number(item.price || 0),
        note: item.note ? String(item.note).trim() : undefined,
      }));

    if (foodItems.length === 0) return;
    const rawTable = String(order.table_number || "");
    const displayTable = /^(Swiggy|Zomato|Takeaway)/i.test(rawTable)
      ? rawTable
      : formatPosTableLabel(rawTable, getSectionNameForTable(rawTable, sections));
    dispatchKitchenKotPrint(
      {
        orderNumber: order.order_number || order.id,
        tableNumber: displayTable,
        items: foodItems,
        notes,
        timestamp: order.created_at,
        returnPath: "/pos",
      },
      "kot",
      order.id,
    );
  };

  const overlayPendingOfflineOrders = (serverList: any[]): any[] => {
    const ops = getOfflineOps();
    if (ops.length === 0) return serverList;
    const settledLocalIds = new Set<string>();
    const settledClientKeys = new Set<string>();
    for (const op of ops) {
      if (op.type === 'settle') {
        op.orderIds.forEach(id => settledLocalIds.add(String(id)));
        op.clientKeys.forEach(ck => settledClientKeys.add(ck));
      }
    }
    const merged = serverList.filter(o =>
      !settledLocalIds.has(String(o.id)) && (!o.client_key || !settledClientKeys.has(String(o.client_key)))
    );
    const seenKeys = new Set(merged.map(o => o.client_key).filter(Boolean));
    for (const op of ops) {
      if (op.type === 'order') {
        if (settledLocalIds.has(String(op.localOrderId)) || settledClientKeys.has(op.clientKey)) continue;
        if (!seenKeys.has(op.clientKey) && op.localOrder) {
          merged.push(op.localOrder);
        }
      }
    }
    return merged;
  };

  const fetchOrders = async () => {
    try {
      const res = await fetch("/api/orders?status=received,pending,preparing,ready,served,billing&limit=300", { cache: 'no-store' });
      if (res.ok) {
        const json = await res.json();
        if (json.success && Array.isArray(json.orders)) {
          const currentKotIds = new Set<string>(json.orders.map((order: any) => String(order.id)));
          const now = Date.now();
          if (kotSeenRef.current) {
            for (const order of json.orders) {
              const orderId = String(order.id);
              if (order.status === "received" && !kotSeenRef.current.has(orderId) && !hasPosKotIntent(order.client_key)) {
                printIncomingOrderKot(order);
              }
            }
          } else {
            // If POS opens just after a waiter order arrived, pick up recent unprinted KOTs
            // without reprinting older orders already settled into the shift.
            for (const order of json.orders) {
              const createdAt = Date.parse(String(order.created_at || ""));
              if (
                order.status === "received" &&
                Number.isFinite(createdAt) &&
                now - createdAt <= 3 * 60 * 1000 &&
                shouldAttemptKotPrint(order.id) &&
                !hasPosKotIntent(order.client_key)
              ) {
                printIncomingOrderKot(order);
              }
            }
          }
          for (const order of json.orders) {
            if (order.status === "received" && shouldRetryKotPrint(order.id) && !hasPosKotIntent(order.client_key)) {
              printIncomingOrderKot(order);
            }
          }
          kotSeenRef.current = currentKotIds;

          // Chime when a table newly requests the bill (replaces the old realtime listener)
          const billingNow = new Set<string>(json.orders.filter((o: any) => o.status === 'billing').map((o: any) => String(o.id)));
          if (billingSeenRef.current) {
            for (const o of json.orders) {
              if (o.status === 'billing' && !billingSeenRef.current.has(String(o.id))) {
                if (audioEnabledRef.current && audioRef.current) {
                  audioRef.current.play().catch(() => {});
                  toast(`Table ${o.table_number} requested the Bill!`, {
                    icon: "🔔",
                    duration: 1000,
                    style: { background: "#ea580c", color: "#fff", fontWeight: "bold" }
                  });
                }
                break;
              }
            }
          }
          billingSeenRef.current = billingNow;
          const nextOrders = overlayPendingOfflineOrders(reconcile(json.orders));
          setOrders(nextOrders);
          try { localStorage.setItem('wb_pos_cache_orders', JSON.stringify(nextOrders)); } catch {}
        }
      }
    } catch {}
    setLoading(false);
  };

  useLive((kind, payload) => {
    if (kind === 'alerts') return;
    fetchOrders();
    if (payload?.event !== 'new' && payload?.event !== 'approval') {
      fetchSettledOrders();
    }
  });

  const fetchSettledOrders = async () => {
    try {
      let shiftCutoff: Date | null = null;
      let dayStartHour = 4;
      try {
        const bRes = await fetch('/api/billing-settings', { cache: 'no-store' });
        if (bRes.ok) {
          const bJson = await bRes.json();
          if (typeof bJson?.settings?.dayStartHour === 'number') {
            dayStartHour = bJson.settings.dayStartHour;
          }
          if (bJson?.shiftState?.active_shift_start) {
            const parsed = new Date(bJson.shiftState.active_shift_start);
            if (Number.isFinite(parsed.getTime())) shiftCutoff = parsed;
          }
        }
      } catch {}
      const bizStart = currentBusinessDayStart(dayStartHour);
      const effectiveFrom = shiftCutoff || bizStart;
      const fetchFrom = new Date(effectiveFrom.getTime() - 24 * 60 * 60 * 1000);
      const isInRegisterWindow = (ts: string | null | undefined) => {
        if (!ts) return false;
        const ms = new Date(ts).getTime();
        if (!Number.isFinite(ms)) return false;
        return shiftCutoff ? ms > shiftCutoff.getTime() : ms >= bizStart.getTime();
      };

      const [res, dueRes, paidRes] = await Promise.all([
        fetch(`/api/orders?status=completed&limit=500&from=${encodeURIComponent(fetchFrom.toISOString())}`, { cache: 'no-store' }),
        fetch('/api/orders?status=due&limit=500', { cache: 'no-store' }),
        fetch('/api/orders?status=paid&limit=500', { cache: 'no-store' }),
      ]);

      const bySession = new Map<string, any>();

      if (res.ok) {
        const json = await res.json();
        if (json.success && Array.isArray(json.orders)) {
          for (const o of json.orders) {
            const fin = getSettledOrderFinancials(o);
            if (!isInRegisterWindow(fin.settledTime || o.created_at)) continue;
            const sessionKey = fin.billSessionId
              ? `SESSION::${fin.billSessionId}`
              : `ORDER::${o.table_number}::${fin.grandTotal}::${new Date(fin.settledTime).toISOString().slice(0, 16)}`;
            const existing = bySession.get(sessionKey);
            if (!existing) {
              bySession.set(sessionKey, {
                ...o,
                allOrders: [o],
                orderIds: [o.id],
              });
            } else {
              existing.allOrders.push(o);
              if (!existing.orderIds.includes(o.id)) existing.orderIds.push(o.id);
            }
          }
        }
      }

      const dueGroups = new Map<string, { meta: any; rows: any[] }>();
      for (const r of [dueRes, paidRes]) {
        if (!r.ok) continue;
        const json = await r.json().catch(() => null);
        if (!json?.success || !Array.isArray(json.orders)) continue;
        for (const o of json.orders) {
          let itArr: any[] = [];
          try { itArr = typeof o.items === 'string' ? JSON.parse(o.items) : o.items; } catch {}
          if (!Array.isArray(itArr)) itArr = [];
          const dueMeta = itArr.find((i: any) => i && i.id === 'DUE_PAYMENT');
          if (!dueMeta) {
            if (o.status === 'paid') {
              const fin = getSettledOrderFinancials(o);
              if (!isInRegisterWindow(fin.settledTime || o.created_at)) continue;
              const sessionKey = fin.billSessionId
                ? `SESSION::${fin.billSessionId}`
                : `ORDER::${o.table_number}::${fin.grandTotal}::${new Date(fin.settledTime).toISOString().slice(0, 16)}`;
              const existing = bySession.get(sessionKey);
              if (!existing) {
                bySession.set(sessionKey, { ...o, allOrders: [o], orderIds: [o.id] });
              } else {
                existing.allOrders.push(o);
                if (!existing.orderIds.includes(o.id)) existing.orderIds.push(o.id);
              }
            }
            continue;
          }
          const dueKey = String(dueMeta.due_id || `${dueMeta.table || o.table_number}_${dueMeta.created_at || o.id}`);
          const grp = dueGroups.get(dueKey);
          if (!grp) dueGroups.set(dueKey, { meta: dueMeta, rows: [o] });
          else grp.rows.push(o);
        }
      }

      for (const [dueKey, grp] of dueGroups.entries()) {
        const firstRow = grp.rows[0];
        const meta = grp.meta;
        const rawPayments = Array.isArray(meta.payments) && meta.payments.length > 0
          ? meta.payments
          : (Number(meta.amount ?? 0) <= 0 && meta.paid_on
              ? [{ amount: Number(meta.total_amount || meta.paid_amount || 0), method: 'CASH', created_at: meta.paid_on }]
              : []);
        rawPayments.forEach((p: any, idx: number) => {
          const paidAmt = Math.round(Number(p?.amount || 0));
          if (paidAmt <= 0 || !isInRegisterWindow(p?.created_at)) return;
          const isClearedEvent = (Number(meta.amount ?? 0) <= 0 || firstRow.status === 'paid') && idx === rawPayments.length - 1;
          bySession.set(`DUE_EVENT::${dueKey}::${idx}`, {
            ...firstRow,
            id: `DUE-${dueKey}-${idx}`,
            order_number: firstRow.order_number || firstRow.id,
            isDuePaymentEvent: true,
            dueEventType: isClearedEvent ? 'cleared' : 'partial',
            dueCustomerName: String(meta.name || '').trim(),
            dueBillTotal: Number(meta.total_amount || meta.amount || paidAmt),
            dueBalanceRemaining: Math.max(0, Number(meta.amount || 0)),
            dueSubtotal: Number(meta.subtotal || 0),
            dueDiscount: Number(meta.discount || 0),
            dueGst: Number(meta.gst || 0),
            dueServiceCharge: Number(meta.service_charge || 0),
            dueAcCharge: Number(meta.ac_charge || 0),
            duePaymentIndex: idx,
            paidAmount: paidAmt,
            payMode: String(p?.method || 'CASH').toUpperCase(),
            settledTime: p.created_at,
            table_number: String(meta.table || firstRow.table_number || ''),
            allOrders: grp.rows,
            orderIds: grp.rows.map((row: any) => row.id),
          });
        });
      }

      const ops = getOfflineOps();
      const serverSessions = Array.from(bySession.values());
      const existingSessionIds = new Set(serverSessions.map(s => String(s.billSessionId || s.id)));
      for (const op of ops) {
        if (op.type === 'settle' && Array.isArray(op.settledSnapshot)) {
          for (const snap of op.settledSnapshot) {
            const sid = String(snap.billSessionId || snap.id || '');
            if (sid && !existingSessionIds.has(sid)) {
              serverSessions.push(snap);
            }
          }
        }
      }

      const sorted = serverSessions.sort((a, b) => {
        const ta = new Date(getSettledOrderFinancials(a).settledTime || a.created_at).getTime();
        const tb = new Date(getSettledOrderFinancials(b).settledTime || b.created_at).getTime();
        return ta - tb;
      });
      setSettledOrders(sorted);
      try { localStorage.setItem('wb_pos_cache_settled', JSON.stringify(sorted)); } catch {}
    } catch {}
  };

  const fetchMenu = async () => {
    try {
      const res = await fetch("/api/menu");
      if (res.ok) {
        const json = await res.json();
        if (json.success && Array.isArray(json.menu) && json.menu.length > 0) {
          const formatted = json.menu.map((d: any) => ({
            id: String(d.id),
            name: d.name,
            category: d.section || d.category || "Main Course",
            price: Number(d.price),
            isVeg: d.isVeg !== false,
            short_code: d.short_code || generateShortCode(d.name),
            short_code_2: d.short_code_2,
            ignore_discount: d.ignore_discount === true,
          }));
          setMenuItems(formatted);
          try { localStorage.setItem('wb_pos_cache_menu', JSON.stringify(formatted)); } catch {}
          return;
        }
      }
    } catch {}

    // Resilient fallback to sample menu only when enabled
    if (BRAND.useSampleMenu && DEFAULT_MENU_ITEMS && DEFAULT_MENU_ITEMS.length > 0) {
      const formatted = DEFAULT_MENU_ITEMS.map((d: any) => ({
        id: String(d.id),
        name: d.name,
        category: d.category || "Main Course",
        price: Number(d.price),
        isVeg: d.isVeg !== false,
        short_code: d.short_code || generateShortCode(d.name),
      }));
      setMenuItems(formatted);
    }
  };

  // Group active orders by table
  const tableGroups: { [table: string]: any } = {};
  orders.forEach(order => {
    const t = String(order.table_number);
    if (!tableGroups[t]) {
      tableGroups[t] = {
        table: t,
        orders: [],
        total: 0,
        requestedBill: false,
        firstOrderTime: order.created_at,
        kotCount: 0
      };
    }
    tableGroups[t].orders.push(order);
    tableGroups[t].total += Number(order.total_amount || 0);
    tableGroups[t].kotCount += 1;
    if (order.status === "billing") {
      tableGroups[t].requestedBill = true;
    }
  });

  // Dynamic Tables across all configured floors
  const configuredTables = extractAllTableNumbers(sections);
  const activeOrderTables = Object.keys(tableGroups).filter(t => !t.match(/^(Swiggy|Zomato|Takeaway)/i));
  const allTableNumbers = Array.from(new Set([...configuredTables, ...activeOrderTables])).sort((a, b) => {
    const sectionIndexA = sections.findIndex(section => section.tables?.includes(a));
    const sectionIndexB = sections.findIndex(section => section.tables?.includes(b));
    if (sectionIndexA !== sectionIndexB) {
      if (sectionIndexA < 0) return 1;
      if (sectionIndexB < 0) return -1;
      return sectionIndexA - sectionIndexB;
    }
    const sectionA = sectionIndexA >= 0 ? sections[sectionIndexA] : getSectionNameForTable(a, sections);
    const sectionB = sectionIndexB >= 0 ? sections[sectionIndexB] : getSectionNameForTable(b, sections);
    return compareTableCodes(normalizeTableCodeForSection(a, sectionA), normalizeTableCodeForSection(b, sectionB));
  });

  const tablesList = allTableNumbers.map(tNum => {
    const group = tableGroups[tNum];
    let status: "FREE" | "OCCUPIED" | "BILLING" = "FREE";
    if (group) {
      status = group.requestedBill ? "BILLING" : "OCCUPIED";
    }

    // Elapsed time calculation
    let elapsedMinutes = 0;
    if (group?.firstOrderTime) {
      const diffMs = new Date().getTime() - new Date(group.firstOrderTime).getTime();
      elapsedMinutes = Math.max(1, Math.floor(diffMs / (1000 * 60)));
    }

    // Item count
    let itemCount = 0;
    if (group) {
      group.orders.forEach((o: any) => {
        try {
          const parsed = typeof o.items === "string" ? JSON.parse(o.items) : o.items;
          if (Array.isArray(parsed)) {
            itemCount += parsed.filter((it: any) => it.id !== "NOTE").reduce((sum: number, it: any) => sum + Number(it.qty || 1), 0);
          }
        } catch (e) {}
      });
      itemCount = roundQty(itemCount);
    }

    // Identify Section dynamically
    const sectionName = getSectionNameForTable(tNum, sections);

    return {
      tableNumber: tNum,
      status,
      group,
      total: group ? group.total : 0,
      itemCount,
      elapsedMinutes,
      sectionName
    };
  });

  // Filter tables by section and status
  const currentSectionTables = tablesList.filter(t => {
    if (selectedSection === "ALL") return true;
    const currentSec = sections.find(s => s.id === selectedSection);
    return currentSec?.tables?.includes(t.tableNumber);
  });

  const filteredTables = currentSectionTables.filter(t => {
    if (statusFilter === "ALL") return true;
    return t.status === statusFilter;
  });

  // Counts
  const freeCount = tablesList.filter(t => t.status === "FREE").length;
  const occupiedCount = tablesList.filter(t => t.status === "OCCUPIED").length;
  const billingCount = tablesList.filter(t => t.status === "BILLING").length;
  const deliveryGroups = Object.values(tableGroups).filter((g: any) => g.table.match(/^(Swiggy|Zomato|Takeaway)/i));

  // Menu Categories
  const categories = ["ALL", ...Array.from(new Set(menuItems.map(m => m.category)))];

  // Cart operations
  const lastAddedCartKeyRef = React.useRef<string | null>(null);

  const addToCart = (item: any, keepSearch = false) => {
    const sourceName = item.menuBaseName || item.name;
    const choices = getMenuNameChoices(sourceName);
    const selectedName = choices.length ? (item.name !== sourceName ? item.name : menuNameSelections[item.id]) : item.name;
    if (choices.length && !selectedName) {
      toast.error("Choose the dish option before adding it");
      return;
    }
    const cartKey = choices.length ? `${item.id}::${selectedName}` : String(item.id);
    const selectedItem = { ...item, name: selectedName, menuBaseName: sourceName, _cartKey: cartKey };
    lastAddedCartKeyRef.current = cartKey;
    if (!keepSearch) setSearchQuery("");
    setQtyDrafts(prev => {
      if (!(cartKey in prev)) return prev;
      const copy = { ...prev };
      delete copy[cartKey];
      return copy;
    });
    setCart(prev => ({
      ...prev,
      [cartKey]: {
        item: selectedItem,
        qty: roundQty((prev[cartKey]?.qty || 0) + 1)
      }
    }));
  };

  const removeFromCart = (itemId: string, preferredName?: string) => {
    setQtyDrafts(prev => {
      const next = { ...prev };
      let changed = false;
      for (const k of Object.keys(next)) {
        if (k === itemId || k.startsWith(`${itemId}::`)) {
          delete next[k];
          changed = true;
        }
      }
      return changed ? next : prev;
    });
    setCart(prev => {
      const preferredKey = preferredName
        ? Object.keys(prev).find(key => (key === itemId || key.startsWith(`${itemId}::`)) && prev[key]?.item?.name === preferredName)
        : undefined;
      const matchedKey = preferredKey || (prev[`${itemId}::${menuNameSelections[itemId]}`]
        ? `${itemId}::${menuNameSelections[itemId]}`
        : (() => {
            const keys = Object.keys(prev).filter(key => key === itemId || key.startsWith(`${itemId}::`));
            return keys[keys.length - 1];
          })());
      if (!matchedKey) return prev;
      const existing = prev[matchedKey];
      if (!existing) return prev;
      if (existing.qty <= 1) {
        const copy = { ...prev };
        delete copy[matchedKey];
        return copy;
      }
      return {
        ...prev,
        [matchedKey]: {
          ...existing,
          qty: roundQty(existing.qty - 1)
        }
      };
    });
  };

  const cartItems = Object.values(cart);
  const cartItemCount = roundQty(cartItems.reduce((acc, c) => acc + c.qty, 0));
  const cartSubtotal = roundMoney(cartItems.reduce((acc, c) => acc + (c.item.price * c.qty), 0));
  const cartDiscountableSubtotal = roundMoney(cartItems.reduce(
    (acc, c) => acc + (c.item.ignore_discount === true ? 0 : c.item.price * c.qty),
    0
  ));

  // Financial calculations for Active Selected Table or Quick Cart
  const activeGroup = selectedTable ? tableGroups[selectedTable] : null;
  const runningSubtotal = activeGroup ? activeGroup.total : 0;
  const combinedSubtotal = roundMoney(runningSubtotal + cartSubtotal);
  const runningDiscountableSubtotal = activeGroup
    ? activeGroup.orders.reduce((sum: number, order: any) => {
        let parsed: any[] = [];
        try {
          parsed = typeof order.items === "string" ? JSON.parse(order.items) : order.items;
        } catch {}
        if (!Array.isArray(parsed)) parsed = [];
        const food = parsed.filter((item: any) =>
          item &&
          item.id !== "NOTE" &&
          item.id !== "SETTLEMENT_INFO" &&
          item.id !== "PAYMENT_METHOD" &&
          item.id !== "CUSTOMER_INFO"
        );
        const parsedSubtotal = food.reduce(
          (lineSum: number, item: any) =>
            lineSum + Number(item.price || 0) * Number(item.qty || item.quantity || 1),
          0
        );
        if (parsedSubtotal <= 0) return sum + Number(order.total_amount || 0);
        return sum + food.reduce(
          (lineSum: number, item: any) =>
            item.ignore_discount === true
              ? lineSum
              : lineSum + Number(item.price || 0) * Number(item.qty || item.quantity || 1),
          0
        );
      }, 0)
    : 0;
  const discountableSubtotal = runningDiscountableSubtotal + cartDiscountableSubtotal;
  const calculatedDiscount = discountMode === "percent"
    ? Math.min(discountableSubtotal, Math.round((discountableSubtotal * discountPercent) / 100))
    : Math.min(discountableSubtotal, customDiscountAmt);

  const discountedSubtotal = roundMoney(Math.max(0, combinedSubtotal - calculatedDiscount));
  const acFull = acAmount(discountedSubtotal, billing);
  const acCharge = applyAc ? acFull : 0;
  const gst = Math.round((discountedSubtotal + acCharge) * 0.05); // 5% GST (2.5% CGST + 2.5% SGST), also on AC charge
  const serviceCharge = 0;
  const grandTotal = roundMoney(discountedSubtotal + acCharge + gst + serviceCharge);

  const calcTableGrandTotal = (subTotal: number) => {
    const ac = billing.acEnabled ? acAmount(subTotal, billing) : 0;
    const tax = Math.round((subTotal + ac) * 0.05);
    return roundMoney(subTotal + ac + tax);
  };

  const printKOTSlip = async (
    tableNumber: string,
    orderNumber: string | number,
    orderId: string | number,
    items: any[],
    notes: string,
    captain: string,
    kotType: "normal" | "running" | "modified" = "normal",
  ) => {
    const kotItems = (items || []).map((cartItem: any) => {
      const resolvedNote = String(cartItem.item?.note || cartItem.note || "").trim();
      return {
        name: String(cartItem.item?.name || cartItem.name || "Item"),
        qty: Number(cartItem.qty ?? 1),
        price: Number(cartItem.item?.price ?? cartItem.price ?? 0),
        note: resolvedNote || undefined,
        oldQty: cartItem.oldQty !== undefined ? Number(cartItem.oldQty) : undefined,
        modified: Boolean(cartItem.modified),
      };
    });

    const rawTable = String(tableNumber || "");
    const displayTable = /^(Swiggy|Zomato|Takeaway)/i.test(rawTable)
      ? rawTable
      : formatPosTableLabel(rawTable, getSectionNameForTable(rawTable, sections));

    await dispatchKitchenKotPrint(
      {
        orderNumber,
        tableNumber: displayTable,
        items: kotItems,
        notes,
        captain,
        timestamp: new Date().toISOString(),
        returnPath: "/pos",
        kotType,
      },
      "kot",
      orderId,
    );
  };

  const mergeRunningOrderItems = (ordersList: any[]) => {
    const merged = new Map<
      string,
      {
        name: string;
        price: number;
        qty: number;
        note?: string;
        lastOrdId: number;
        lastOrdStatus: string;
        lastOrdNumber: string | number;
        lastItemId: string;
        lastItemQty: number;
      }
    >();
    for (const ord of ordersList || []) {
      let items: any[] = [];
      try { items = typeof ord.items === "string" ? JSON.parse(ord.items) : ord.items; } catch {}
      if (!Array.isArray(items)) continue;
      for (const it of items) {
        if (it.id === "NOTE") continue;
        const name = String(it.name || "Item");
        const price = Number(it.price || 0);
        const qty = Number(it.qty || 1);
        const note = it.note ? String(it.note) : "";
        const key = `${name}::${price}`;
        const existing = merged.get(key);
        if (existing) {
          existing.qty += qty;
          if (note) existing.note = existing.note ? `${existing.note}, ${note}` : note;
          existing.lastOrdId = ord.id;
          existing.lastOrdStatus = ord.status;
          existing.lastOrdNumber = ord.order_number;
          existing.lastItemId = String(it.id);
          existing.lastItemQty = qty;
        } else {
          merged.set(key, {
            name,
            price,
            qty,
            note,
            lastOrdId: ord.id,
            lastOrdStatus: ord.status,
            lastOrdNumber: ord.order_number,
            lastItemId: String(it.id),
            lastItemQty: qty,
          });
        }
      }
    }
    return Array.from(merged.values());
  };

  const handlePrintModifiedKot = async (
    tableNumber: string,
    ordersList: any[],
    mergedItems: Array<{ name: string; price: number; qty: number; note?: string }>,
  ) => {
    const pending = pendingKotMods[tableNumber];
    const changes = pending?.changes || {};
    const seenKeys = new Set<string>();

    const kotItems = mergedItems.map((it) => {
      const key = `${it.name}::${it.price}`;
      seenKeys.add(key);
      const ch = changes[key];
      if (ch && ch.oldQty !== ch.newQty) {
        return {
          name: it.name,
          qty: ch.newQty,
          price: it.price,
          note: ch.note || it.note || undefined,
          oldQty: ch.oldQty,
          modified: true,
        };
      }
      return {
        name: it.name,
        qty: it.qty,
        price: it.price,
        note: it.note || undefined,
      };
    });

    for (const [key, ch] of Object.entries(changes)) {
      if (!seenKeys.has(key) && (ch.newQty === 0 || ch.oldQty !== ch.newQty)) {
        kotItems.push({
          name: ch.name,
          qty: ch.newQty,
          price: ch.price,
          note: ch.note || undefined,
          oldQty: ch.oldQty,
          modified: true,
        });
      }
    }

    if (kotItems.length === 0) {
      return toast.error("No items to print on Modified KOT");
    }

    const orderNum =
      pending?.orderNumber ||
      ordersList[ordersList.length - 1]?.order_number ||
      ordersList[0]?.order_number ||
      "-";
    const captainName = ordersList[ordersList.length - 1]?.captain_name || selectedCaptain || "";

    await printKOTSlip(
      tableNumber,
      orderNum,
      `MOD-${tableNumber}-${Date.now()}`,
      kotItems,
      "",
      captainName,
      "modified",
    );

    setPendingKotMods((prev) => {
      const next = { ...prev };
      delete next[tableNumber];
      return next;
    });
    toast.success("Modified KOT printed!");
  };

  const handleBackFromTable = async (clearCart = false) => {
    const tbl = selectedTable;
    if (tbl && Object.keys(pendingKotMods[tbl]?.changes || {}).length > 0) {
      const ordersList = tableGroups[tbl]?.orders || [];
      const mergedItems = mergeRunningOrderItems(ordersList);
      await handlePrintModifiedKot(tbl, ordersList, mergedItems);
    }
    if (clearCart) setCart({});
    setSelectedTable(null);
    if (activeView === 'quick_bill') setActiveView('tables');
  };

  // 1. PUNCH KOT (Saves to Kitchen via secure backend API & alerts speech engine)
  const punchKotOrder = async (opts?: { skipPrint?: boolean; skipBillPrint?: boolean; deferClearTable?: boolean }): Promise<{ id: number; order: any } | null> => {
    if (!selectedTable) return null;
    if (cartItems.length === 0) {
      toast.error("Please add at least 1 dish to punch KOT");
      return null;
    }
    if (isPunching) return null;

    const skipPrint = opts?.skipPrint === true;
    const isRunningTable = Boolean(activeGroup && activeGroup.orders.length > 0);
    const isParcelOrder =
      activeView === 'quick_bill' ||
      Boolean(selectedTable && /^(Takeaway|Swiggy|Zomato)/i.test(selectedTable));
    const snapOrders = activeGroup ? [...activeGroup.orders] : [];
    const snapSubtotal = combinedSubtotal;
    const snapDiscount = calculatedDiscount;
    const snapGst = gst;
    const snapServiceCharge = serviceCharge;
    const snapGrandTotal = grandTotal;
    const targetTable = selectedTable;

    setIsPunching(true);

    const formattedItems = cartItems.map(c => ({
      id: c.item.id,
      name: c.item.name,
      price: c.item.price,
      qty: c.qty,
      image: null,
      ignore_discount: c.item.ignore_discount === true,
      ...(c.item?.note && String(c.item.note).trim() ? { note: String(c.item.note).trim() } : {}),
    }));

    if (cookingNotes.trim()) {
      formattedItems.push({
        id: "NOTE",
        name: `Kitchen Note (${selectedCaptain}): ${cookingNotes.trim()}`,
        price: 0,
        qty: 1,
        image: null,
        ignore_discount: false,
      });
    }

    let posKotIntentKey: string | null = null;
    try {
      const orderBody = { table_number: targetTable, items: formattedItems };
      const idemKey = newKey();
      posKotIntentKey = idemKey;
      registerPosKotIntent(idemKey);
      let res: Response;
      try {
        res = await fetch("/api/orders", {
          method: "POST",
          headers: { "Content-Type": "application/json", "Idempotency-Key": idemKey },
          body: JSON.stringify(orderBody)
        });
      } catch (netErr) {
        if (isNetworkError(netErr)) {
          // No connection: save locally, update running table & print KOT via QZ Tray, then auto-sync when online
          clearPosKotIntent(idemKey);
          posKotIntentKey = null;
          const localId = -Date.now();
          const localOrderNum = Math.floor(100000 + Math.random() * 899999);
          const localOrder = {
            id: localId,
            order_number: localOrderNum,
            table_number: targetTable,
            status: "received",
            total_amount: cartSubtotal,
            items: JSON.stringify(formattedItems),
            created_at: new Date().toISOString(),
            client_key: idemKey,
            _offline: true,
          };
          enqueueOfflineOrder({
            localOrderId: localId,
            clientKey: idemKey,
            body: orderBody,
            localOrder,
          });
          setOrders(prev => {
            const next = [...prev, localOrder];
            try { localStorage.setItem('wb_pos_cache_orders', JSON.stringify(next)); } catch {}
            return next;
          });
          if (!skipPrint) {
            await printKOTSlip(
              targetTable,
              localOrderNum,
              localId,
              cartItems,
              cookingNotes,
              selectedCaptain,
              isRunningTable ? "running" : "normal",
            );
            if (isParcelOrder && !opts?.skipBillPrint) {
              const billOrders = [...snapOrders, localOrder];
              await printOfficialInvoice(
                targetTable,
                billOrders,
                snapSubtotal,
                snapDiscount,
                snapGst,
                snapServiceCharge,
                snapGrandTotal,
              );
            }
          }
          toast("Offline — KOT saved & printed locally, will sync automatically", { icon: "📶", duration: 1800 });
          resetCart();
          setCookingNotes("");
          if (!opts?.deferClearTable) {
            setSelectedTable(null);
            setActiveView('tables');
          }
          return { id: localId, order: localOrder };
        }
        throw netErr;
      }

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.message || "Failed to punch KOT");
      }

      const orderNumber = data.orderNumber || Math.floor(1000 + Math.random() * 9000);

      toast.success(`KOT #${orderNumber} Dispatched to Kitchen!`, {
        icon: "🔥",
        duration: 1000
      });

      if (data.order?.id !== undefined && data.order?.id !== null) {
        if (!skipPrint) {
          await printKOTSlip(
            targetTable,
            orderNumber,
            data.order.id,
            cartItems,
            cookingNotes,
            selectedCaptain,
            isRunningTable ? "running" : "normal",
          );

          // In POS Takeaway / Online (parcel), immediately print the Bill back-to-back after KOT
          if (isParcelOrder && !opts?.skipBillPrint) {
            const billOrders = [...snapOrders, data.order];
            await printOfficialInvoice(
              targetTable,
              billOrders,
              snapSubtotal,
              snapDiscount,
              snapGst,
              snapServiceCharge,
              snapGrandTotal,
            );
          }
        } else {
          // "KOT Only" intentionally skips printing; mark seen & skipped so fetchOrders() does not auto-print it.
          kotSeenRef.current?.add(String(data.order.id));
          markKotPrintSkipped(data.order.id);
        }
        clearPosKotIntent(idemKey);
        posKotIntentKey = null;
      } else {
        clearPosKotIntent(idemKey);
        posKotIntentKey = null;
        console.error("POS order response did not include an id; KOT print was skipped for deduplication safety.");
      }

      // Reset cart and return to tables view (unless caller settles immediately after)
      resetCart();
      setCookingNotes("");
      fetchOrders();
      if (!opts?.deferClearTable) {
        setSelectedTable(null);
        setActiveView('tables');
      }
      return data.order?.id ? { id: data.order.id, order: data.order } : null;
    } catch (err: any) {
      toast.error(err.message || "Failed to punch KOT");
      return null;
    } finally {
      if (posKotIntentKey) clearPosKotIntent(posKotIntentKey);
      setIsPunching(false);
    }
  };

  const handlePunchKOT = async (skipPrint: boolean | any = false) => {
    const punched = await punchKotOrder({ skipPrint: skipPrint === true });
    return punched?.id || null;
  };

  const handleQuickBillInstantSettle = async (payMethod: 'CASH' | 'UPI' | 'SWIGGY' | 'ZOMATO') => {
    const tableNum = selectedTable || '';
    if (!tableNum) return;
    const snapOrders = activeGroup ? [...activeGroup.orders] : [];
    const snapSubtotal = combinedSubtotal;
    const snapDiscount = calculatedDiscount;
    const snapGst = gst;
    const snapServiceCharge = serviceCharge;
    const snapGrandTotal = grandTotal;

    const punched = await punchKotOrder({ skipPrint: false, skipBillPrint: true, deferClearTable: true });
    const billOrders = Array.from(
      new Map(
        [...snapOrders, ...(punched?.order ? [punched.order] : [])]
          .filter(Boolean)
          .map((o: any) => [o.id, o]),
      ).values(),
    );
    const ids = billOrders.map((o: any) => o.id).filter(Boolean);
    if (ids.length === 0) return;

    // Print Bill immediately after KOT, then settle
    await printOfficialInvoice(
      tableNum,
      billOrders,
      snapSubtotal,
      snapDiscount,
      snapGst,
      snapServiceCharge,
      snapGrandTotal,
      payMethod,
      undefined,
      true,
    );
    await markPaid(tableNum, ids, payMethod, undefined, {
      subtotal: snapSubtotal,
      discount: snapDiscount,
      gst: snapGst,
      serviceCharge: snapServiceCharge,
      grandTotal: snapGrandTotal,
    });
    setActiveView('tables');
  };

  // 2. SETTLE BILL & CLEAR TABLE
  const markPaid = async (
    tableNumber: string, 
    orderIds: number[], 
    paymentMethod: 'CASH' | 'UPI' | 'SWIGGY' | 'ZOMATO' | 'SPLIT' | 'DUE', 
    customerPhoneNum?: string,
    financials?: {
      subtotal?: number;
      discount?: number;
      discountFromGrand?: boolean;
      gst?: number;
      serviceCharge?: number;
      grandTotal?: number;
    },
    splitDetails?: {
      cash?: number;
      upi?: number;
    }
  ) => {
    setPendingRemoved(orderIds);
    setApplyAc(true);
    setOrders(prev => {
      const updated = prev.filter(o => o.table_number !== tableNumber);
      if (typeof window !== 'undefined') {
        try { localStorage.setItem('wb_pos_active_backup', JSON.stringify(updated)); } catch {}
      }
      return updated;
    });

    try {
      const staffPin = typeof window !== 'undefined' ? (sessionStorage.getItem('wb_station_pin') || '1234') : '1234';
      const res = await fetch('/api/orders/update', {
        method: 'POST',
        headers: { 
          'Content-Type': 'application/json',
          'x-staff-pin': staffPin
        },
        body: JSON.stringify({ 
          orderIds, 
          status: 'completed', 
          paymentMethod, 
          customerPhone: customerPhoneNum || customerPhone,
          ...(financials || {}),
          acCharge: billing.acEnabled ? applyAc : undefined,
          splitCash: splitDetails?.cash,
          splitUpi: splitDetails?.upi
        })
      });
      const data = await res.json();
      if (!data.success) throw new Error(data.message || 'Failed to mark as paid');

      toast.success(`Table ${tableNumber} Settled & Marked Available!`, { icon: "✅" });
      setPendingKotMods((prev) => {
        if (!prev[tableNumber]) return prev;
        const next = { ...prev };
        delete next[tableNumber];
        return next;
      });
      setSelectedTable(null);
      resetCart();
      setDiscountPercent(0);
      setCustomDiscountAmt(0);
      setCustomerPhone("");
      setCustomerName("");
      fetchOrders();
      fetchSettledOrders();
    } catch (e: any) {
      if (isNetworkError(e)) {
        const settledAt = new Date().toISOString();
        const billSessionId = `OFFLINE-${Date.now().toString(36).toUpperCase()}`;
        const matchingOrders = orders.filter(o => orderIds.includes(o.id) || o.table_number === tableNumber);
        const clientKeys = matchingOrders.map(o => o.client_key).filter(Boolean);
        const allItems: any[] = [];
        for (const o of matchingOrders) {
          try {
            const parsed = typeof o.items === 'string' ? JSON.parse(o.items) : o.items;
            if (Array.isArray(parsed)) allItems.push(...parsed);
          } catch {}
        }
        const itemsSubtotal = roundMoney(
          allItems.reduce((sum, it) => {
            if (!it || ['NOTE', 'SETTLEMENT_INFO', 'PAYMENT_METHOD', 'CUSTOMER_INFO', 'DUE_PAYMENT'].includes(String(it.id))) return sum;
            const price = Number(it.price || 0);
            const qty = Number(it.qty ?? it.quantity ?? 1);
            return Number.isFinite(price) && Number.isFinite(qty) && qty > 0 ? sum + price * qty : sum;
          }, 0)
        );
        const ordersSubtotal = roundMoney(
          matchingOrders.reduce((sum, o) => sum + Number(o.total_amount || 0), 0)
        );
        const fallbackSubtotal = itemsSubtotal > 0 ? itemsSubtotal : ordersSubtotal;
        const resolvedSubtotal = financials?.subtotal ?? fallbackSubtotal;
        const resolvedDiscount = financials?.discount ?? 0;
        const netFood = Math.max(0, resolvedSubtotal - resolvedDiscount);
        const resolvedAc = billing.acEnabled && applyAc ? acAmount(netFood, billing) : 0;
        const resolvedGst = financials?.gst ?? Math.round((netFood + resolvedAc) * 0.05);
        const resolvedSc = financials?.serviceCharge ?? 0;
        const resolvedGrandTotal = financials?.grandTotal ?? Math.round(netFood + resolvedAc + resolvedGst + resolvedSc);

        const settlementMeta = {
          id: 'SETTLEMENT_INFO',
          settled_at: settledAt,
          bill_session_id: billSessionId,
          payment_method: paymentMethod,
          subtotal: resolvedSubtotal,
          discount: resolvedDiscount,
          gst: resolvedGst,
          service_charge: resolvedSc,
          ac_charge: resolvedAc,
          grand_total: resolvedGrandTotal,
          split_cash: splitDetails?.cash,
          split_upi: splitDetails?.upi,
        };
        const offlineSettledRow = {
          id: matchingOrders[0]?.id || -Date.now(),
          order_number: matchingOrders[0]?.order_number || Math.floor(100000 + Math.random() * 899999),
          table_number: tableNumber,
          status: 'completed',
          created_at: matchingOrders[0]?.created_at || settledAt,
          items: JSON.stringify([...allItems.filter(it => it?.id !== 'SETTLEMENT_INFO'), settlementMeta]),
          allOrders: matchingOrders,
          orderIds,
          billSessionId,
          _offline: true,
        };

        enqueueOfflineSettle({
          tableNumber,
          orderIds,
          clientKeys,
          body: {
            status: 'completed',
            paymentMethod,
            customerPhone: customerPhoneNum || customerPhone,
            ...(financials || {}),
            acCharge: billing.acEnabled ? applyAc : undefined,
            splitCash: splitDetails?.cash,
            splitUpi: splitDetails?.upi,
          },
          settledSnapshot: [offlineSettledRow],
        });

        setOrders(prev => {
          const next = prev.filter(o => !orderIds.includes(o.id) && o.table_number !== tableNumber);
          try { localStorage.setItem('wb_pos_active_backup', JSON.stringify(next)); } catch {}
          try { localStorage.setItem('wb_pos_cache_orders', JSON.stringify(next)); } catch {}
          return next;
        });
        setSettledOrders(prev => {
          const next = [...prev, offlineSettledRow];
          try { localStorage.setItem('wb_pos_cache_settled', JSON.stringify(next)); } catch {}
          return next;
        });

        toast.success(`Offline — Table ${tableNumber} settled locally (will sync when online)`, { icon: "📶" });
        setSelectedTable(null);
        resetCart();
        setDiscountPercent(0);
        setCustomDiscountAmt(0);
        setCustomerPhone("");
        setCustomerName("");
        return;
      }

      clearPending(orderIds);
      fetchOrders();
      toast.error(e.message || "Failed to mark as paid");
    }
  };

  const recordDue = async () => {
    if (!dueModal.data) return;
    const cleanName = dueName.trim();
    const cleanPhone = duePhone.replace(/\D/g, '').slice(-10);
    if (!cleanName || cleanPhone.length !== 10) {
      toast.error("Enter customer name and a valid 10-digit phone number");
      return;
    }
    const paidAmount = Math.round(Number(duePaidAmount));
    if (!Number.isFinite(paidAmount) || paidAmount < 0 || paidAmount >= dueModal.data.grandTotal) {
      toast.error("Enter an amount below the bill total so a balance remains due");
      return;
    }

    try {
      const staffPin = typeof window !== 'undefined' ? (sessionStorage.getItem('wb_station_pin') || '1234') : '1234';
      const res = await fetch('/api/admin/due-payments', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-staff-pin': staffPin,
        },
        body: JSON.stringify({
          name: cleanName,
          phone: cleanPhone,
          paidAmount,
          paymentMethod: dueModal.data.paymentMethod,
          discount: dueModal.data.discount,
          serviceChargeEnabled: dueModal.data.serviceChargeEnabled,
          acCharge: dueModal.data.acCharge,
          table: dueModal.data.tableNumber,
          order_ids: dueModal.data.orderIds,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Could not record due');

      toast.success(paidAmount > 0 ? `₹${paidAmount} received · ₹${data.balanceDue} due for ${cleanName}` : `₹${data.balanceDue} due recorded for ${cleanName}`);
      setDueModal({ isOpen: false, data: null });
      setDueName("");
      setDuePhone("");
      setDuePaidAmount("0");
      setSelectedTable(null);
      resetCart();
      fetchOrders();
      fetchSettledOrders();
    } catch (error: any) {
      toast.error(error.message || 'Could not record due');
    }
  };

  // 3. TABLE TRANSFER / SHIFT (Using secure backend API)
  const handleShiftTable = async () => {
    if (!selectedTable || !targetShiftTable) return;
    if (selectedTable === targetShiftTable) return toast.error("Choose a different table");
    const group = tableGroups[selectedTable];
    if (!group || group.orders.length === 0) return;

    try {
      const staffPin = typeof window !== 'undefined' ? (sessionStorage.getItem('wb_station_pin') || '1234') : '1234';
      const orderIds = group.orders.map((o: any) => o.id);
      const res = await fetch('/api/orders/update', {
        method: 'POST',
        headers: { 
          'Content-Type': 'application/json',
          'x-staff-pin': staffPin
        },
        body: JSON.stringify({ orderIds, newTableNumber: targetShiftTable })
      });
      const data = await res.json();
      if (!data.success) throw new Error(data.message || 'Failed to shift table');

      toast.success(`Shifted ${formatPosTableLabel(selectedTable, getSectionNameForTable(selectedTable, sections))} ➜ ${formatPosTableLabel(targetShiftTable, getSectionNameForTable(targetShiftTable, sections))}!`, { icon: "🔄" });
      setIsShiftModalOpen(false);
      setSelectedTable(targetShiftTable);
      setTargetShiftTable("");
      fetchOrders();
    } catch (e: any) {
      toast.error(e.message || "Failed to shift table");
    }
  };

  // 4. PRINT 80MM PETPOOJA GST INVOICE WITH DYNAMIC UPI QR
  const printingBillLockRef = useRef<{ inFlight: boolean; lastPrintedAt: number }>({
    inFlight: false,
    lastPrintedAt: 0,
  });

  const printOfficialInvoice = async (
    tableNumber: string, 
    groupOrders: any[], 
    subTot: number, 
    discAmt: number, 
    gstAmt: number, 
    scAmt: number, 
    gTotal: number, 
    payMethod?: string,
    splitDetails?: { cash: number; upi: number },
    skipBillingStatusUpdate = false,
  ) => {
    const lock = printingBillLockRef.current;
    if (lock.inFlight || Date.now() - lock.lastPrintedAt < 2000) {
      return;
    }
    lock.inFlight = true;
    try {
    const now = new Date();
    const day = String(now.getDate()).padStart(2, '0');
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const year = String(now.getFullYear()).slice(-2);
    let hours = now.getHours();
    const minutes = String(now.getMinutes()).padStart(2, '0');
    const ampm = hours >= 12 ? 'PM' : 'AM';
    hours = hours % 12 || 12;
    const formattedDate = `${day}/${month}/${year} ${String(hours).padStart(2, '0')}:${minutes} ${ampm}`;

    const firstOrder = groupOrders[0];
    const orderNum = firstOrder?.order_number || firstOrder?.id || 101;
    const isAlreadySettled = groupOrders.some((o: any) => o.status === 'completed');
    const existingFin = isAlreadySettled ? getSettledOrderFinancials(firstOrder) : null;
    // Sequential GST invoice number from the server (same number every time for this bill)
    let invoiceNo = existingFin?.invoiceNo || `HWB-${String(orderNum).padStart(4, '0')}`;
    if (!existingFin?.invoiceNo) {
      try {
        const ir = await fetch('/api/orders/invoice', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            orderIds: groupOrders.map((o: any) => o.id),
            discountMode,
            discountValue: discountMode === 'percent' ? discountPercent : customDiscountAmt,
          }),
        });
        const ij = await ir.json();
        if (ij?.success && ij.invoiceNo) invoiceNo = ij.invoiceNo;
        if (!isAlreadySettled && ij?.success && Number.isFinite(Number(ij.discountAmount))) {
          discAmt = Number(ij.discountAmount);
        }
      } catch {}
    }

    const isDelivery = String(tableNumber || '').match(/^(Swiggy|Zomato|Takeaway)/i);
    const orderType = isDelivery ? tableNumber : 'Dine-in';
    const location = isDelivery ? 'Counter' : `Table ${tableNumber}`;
    const formattedTableLabel = formatPosTableLabel(String(tableNumber || ''), getSectionNameForTable(String(tableNumber || ''), sections));
    const billHeading = isDelivery ? String(tableNumber || '').toUpperCase() : `TABLE ${formattedTableLabel}`;

    const META_IDS = new Set(['NOTE', 'SETTLEMENT_INFO', 'PAYMENT_METHOD', 'CUSTOMER_INFO', 'RESERVATION_DETAILS', 'DUE_PAYMENT']);
    const rawBillItems = groupOrders.flatMap(order => {
      let parsed: any[] = [];
      try { parsed = typeof order.items === 'string' ? JSON.parse(order.items) : order.items; } catch(e) {}
      if (!Array.isArray(parsed)) parsed = [];
      return parsed.filter((it: any) => it && !META_IDS.has(String(it.id)));
    }).map((it: any) => ({
      name: String(it.name || 'Item'),
      qty: Number(it.qty || 1),
      price: Number(it.price || 0),
    }));

    const billItemsMap = new Map<string, { name: string; qty: number; price: number }>();
    for (const it of rawBillItems) {
      const key = `${it.name}::${it.price}`;
      const existing = billItemsMap.get(key);
      if (existing) {
        existing.qty = roundQty(existing.qty + it.qty);
      } else {
        billItemsMap.set(key, { ...it });
      }
    }
    const billItems = Array.from(billItemsMap.values());

    const itemsRows = billItems.map((it) => `
      <tr>
        <td style="padding: 4px 0; text-align: left; font-weight: 700; word-break: break-word;">${escapeHtml(it.name)}</td>
        <td style="padding: 4px 0; text-align: center; font-weight: 700;">${escapeHtml(roundQty(Number(it.qty)))}</td>
        <td style="padding: 4px 0; text-align: right; font-weight: 700;">${escapeHtml(it.price)}</td>
        <td style="padding: 4px 0; text-align: right; font-weight: 800;">${roundMoney(Number(it.price) * Number(it.qty))}</td>
      </tr>
    `).join('');

    const netFood = Math.max(0, subTot - discAmt);
    const acAmt = Math.max(0, Math.round(gTotal - netFood - gstAmt - scAmt));
    const cgst = ((netFood + acAmt) * 0.025).toFixed(2);
    const sgst = ((netFood + acAmt) * 0.025).toFixed(2);
    const exactTax = Number(cgst) + Number(sgst);
    const exactSum = netFood + acAmt + exactTax + scAmt;
    const roundOff = (gTotal - exactSum).toFixed(2);
    const paidLabel = payMethod === 'SPLIT'
      ? 'PAID'
      : payMethod ? `PAID • ${payMethod}` : '';

    const invoiceHtml = `
      <!DOCTYPE html>
      <html>
        <head>
          <title>Bill - ${location}</title>
          <style>
            @page { margin: 0; size: 80mm auto; }
            * { box-sizing: border-box; }
            html, body { width: 100%; max-width: 100%; overflow-x: hidden; background: #fff; }
            @media print {
              .no-print { display: none !important; }
            }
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
            ${(BRAND.gstin || BRAND.fssai) ? `<div class="header-sub">${escapeHtml([BRAND.gstin ? `GSTIN: ${BRAND.gstin}` : '', BRAND.fssai ? `FSSAI: ${BRAND.fssai}` : ''].filter(Boolean).join(' • '))}</div>` : ''}
            <div class="header-sub">Contact: ${escapeHtml(BRAND.phone)}</div>
          </div>
          <div class="divider"></div>
          <div class="text-center bold" style="font-size: 13px; letter-spacing: 1.5px; margin: 2px 0;">${escapeHtml(billHeading)}</div>
          <div class="divider"></div>
          <table class="meta-grid">
            <tr><td class="text-left" style="width:35%;">Date</td><td class="text-right bold">${formattedDate}</td></tr>
            <tr><td class="text-left">Type</td><td class="text-right bold">${orderType}</td></tr>
            <tr><td class="text-left">Location</td><td class="text-right bold">${escapeHtml(location)}</td></tr>
            <tr><td class="text-left">Cashier / Captain</td><td class="text-right bold">${escapeHtml(selectedCaptain)}</td></tr>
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
          ${discAmt > 0 ? `<div class="calc-row" style="font-weight:900;"><span>Discount</span><span>-₹${discAmt}</span></div>` : ''}
          <div class="calc-row"><span>CGST (2.5%)</span><span>₹${cgst}</span></div>
          <div class="calc-row"><span>SGST (2.5%)</span><span>₹${sgst}</span></div>
          ${acAmt > 0 ? `<div class="calc-row"><span>${escapeHtml(billing.acLabel)}</span><span>₹${acAmt}</span></div>` : ''}
          ${scAmt > 0 ? `<div class="calc-row"><span>Service Charge (5%)</span><span>₹${scAmt}</span></div>` : ''}
          ${Number(roundOff) !== 0 ? `<div class="calc-row"><span>Round Off</span><span>${roundOff}</span></div>` : ''}
          <div class="divider"></div>
          <div class="total-row"><span>GRAND TOTAL</span><span>₹${gTotal}</span></div>
          <div class="divider"></div>
          ${payMethod ? `<div class="text-center bold" style="font-size: 13px; margin: 4px 0 2px 0; letter-spacing: 0.5px; border: 1.5px solid #000; padding: 3px 4px; border-radius: 4px;">${paidLabel}</div>` : ''}
          <div class="text-center bold" style="font-size: 10.5px; color: #000; margin-bottom: 4px;">
            Taxes as applicable
          </div>
          <div class="text-center">
            <div class="footer-text">Thank you! Please visit again!</div>
          </div>
          <script>
            window.onload = function() {
              window.focus();
              setTimeout(function() { 
                try { window.print(); } catch(e) {} 
              }, 400);
            };

            window.onafterprint = function() {
              if (window.opener) {
                setTimeout(function() {
                  try { window.close(); } catch(e) {}
                }, 500);
              }
            };
          </script>
        </body>
      </html>
    `;

    const orderIdsToBill = groupOrders.map((o: any) => o.id).filter(Boolean);
    if (!skipBillingStatusUpdate && orderIdsToBill.length > 0) {
      setOrders(prev => prev.map(o => orderIdsToBill.includes(o.id) ? { ...o, status: "billing" } : o));
      fetch("/api/orders/update", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderIds: orderIdsToBill, status: "billing" }),
      }).then(() => fetchOrders()).catch(() => {});
    }

    const billPrintResult = await printFinalCustomerBill("bill", invoiceHtml);
    if (billPrintResult !== "manual") return;

    const printWindow = window.open('', '', 'width=420,height=700');
    if (!printWindow) {
      toast.error('Please allow popups to print receipts');
      return;
    }
    printWindow.document.open();
    printWindow.document.write(invoiceHtml);
    printWindow.document.close();
    } finally {
      printingBillLockRef.current.inFlight = false;
      printingBillLockRef.current.lastPrintedAt = Date.now();
    }
  };

  const openEditSettledBillModal = (ord: any) => {
    const ordersInBill: any[] = Array.isArray(ord.allOrders) && ord.allOrders.length > 0 ? ord.allOrders : [ord];
    const META_IDS = new Set(['NOTE', 'SETTLEMENT_INFO', 'PAYMENT_METHOD', 'CUSTOMER_INFO', 'RESERVATION_DETAILS', 'DUE_PAYMENT']);
    const mergedMap = new Map<string, { id: string; name: string; price: number; qty: number; ignore_discount?: boolean }>();

    for (const o of ordersInBill) {
      let parsed: any[] = [];
      try { parsed = typeof o.items === 'string' ? JSON.parse(o.items) : o.items; } catch {}
      if (!Array.isArray(parsed)) continue;
      for (const it of parsed) {
        if (!it || META_IDS.has(String(it.id))) continue;
        const name = String(it.name || '').trim();
        const price = Number(it.price || 0);
        const qty = Number(it.qty ?? it.quantity ?? 1);
        if (!name || !Number.isFinite(qty) || qty <= 0) continue;
        const key = `${name.toLowerCase()}::${price}`;
        const existing = mergedMap.get(key);
        if (existing) {
          existing.qty = Math.round((existing.qty + qty) * 100) / 100;
        } else {
          mergedMap.set(key, {
            id: String(it.id || key),
            name,
            price,
            qty,
            ignore_discount: it.ignore_discount === true,
          });
        }
      }
    }

    const fin = getSettledOrderFinancials(ord);
    const validModes = ['CASH', 'UPI', 'SWIGGY', 'ZOMATO', 'SPLIT'] as const;
    const payMethod = (validModes as readonly string[]).includes(fin.payMode)
      ? (fin.payMode as 'CASH' | 'UPI' | 'SWIGGY' | 'ZOMATO' | 'SPLIT')
      : 'CASH';

    setEditBillModal({
      isOpen: true,
      ord,
      items: Array.from(mergedMap.values()),
      discount: ord.isDuePaymentEvent ? Number(ord.dueDiscount || 0) : Number(fin.discount || 0),
      acCharge: ord.isDuePaymentEvent ? Number(ord.dueAcCharge || 0) > 0 : Number(fin.acCharge || 0) > 0,
      serviceCharge: ord.isDuePaymentEvent ? Number(ord.dueServiceCharge || 0) > 0 : Number(fin.serviceCharge || 0) > 0,
      paymentMethod: payMethod,
      splitCash: payMethod === 'SPLIT'
        ? Number(fin.splitCash ?? Math.round(fin.grandTotal / 2))
        : (payMethod === 'CASH' ? fin.grandTotal : 0),
      duePaidAmount: ord.isDuePaymentEvent ? Number(ord.paidAmount || 0) : undefined,
      search: '',
      saving: false,
    });
  };

  const handleSaveEditedSettledBill = async (shouldReprint: boolean) => {
    if (!editBillModal.ord || editBillModal.saving) return;
    if (editBillModal.items.length === 0) {
      toast.error('Bill must have at least 1 item');
      return;
    }

    setEditBillModal(prev => ({ ...prev, saving: true }));
    try {
      const targetOrderIds = Array.isArray(editBillModal.ord.orderIds) && editBillModal.ord.orderIds.length > 0
        ? editBillModal.ord.orderIds
        : [editBillModal.ord.id];

      const res = await fetch('/api/orders/update', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderIds: targetOrderIds,
          editSettledBill: {
            items: editBillModal.items,
            discount: editBillModal.discount,
            acCharge: editBillModal.acCharge,
            serviceCharge: editBillModal.serviceCharge ? 1 : 0,
            paymentMethod: editBillModal.paymentMethod,
            splitCash: editBillModal.paymentMethod === 'SPLIT' ? editBillModal.splitCash : undefined,
            ...(editBillModal.ord.isDuePaymentEvent ? {
              duePaymentIndex: editBillModal.ord.duePaymentIndex,
              duePaidAmount: editBillModal.duePaidAmount,
            } : {}),
          },
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.message || 'Could not update bill');
      }

      const fin = json.financials;
      const updatedOrd = json.order;
      const tableNum = editBillModal.ord.table_number;

      toast.success(`Bill updated to ₹${fin.grandTotal} (no duplicate added)`);
      setEditBillModal(prev => ({ ...prev, isOpen: false, ord: null, saving: false }));
      await fetchSettledOrders();

      if (shouldReprint && updatedOrd) {
        await printOfficialInvoice(
          tableNum,
          [updatedOrd],
          fin.subtotal,
          fin.discount,
          fin.gst,
          fin.serviceCharge,
          fin.grandTotal,
          fin.paymentMethod,
          fin.paymentMethod === 'SPLIT'
            ? { cash: Number(fin.splitCash || 0), upi: Number(fin.splitUpi || 0) }
            : undefined
        );
      }
    } catch (err: any) {
      toast.error(err?.message || 'Failed to update settled bill');
      setEditBillModal(prev => ({ ...prev, saving: false }));
    }
  };

  // WhatsApp Bill Handlers
  const handleSendWa = () => {
    if (!waModal.data || !waModal.paymentMethod) return;
    const { tableNumber, groupOrders, grandTotal, subtotal, discount, gst, serviceCharge } = waModal.data;
    const cleanPhone = waPhone.replace(/\D/g, '');
    if (cleanPhone.length < 10) return toast.error("Enter valid 10-digit mobile number");

    const orderIds = groupOrders.map((o: any) => (o.bill_sig ? `${o.id}.${o.bill_sig}` : String(o.id))).join('-');

    const splitObj = waModal.paymentMethod === 'SPLIT' 
      ? { cash: splitCashAmt, upi: Math.max(0, grandTotal - splitCashAmt) } 
      : undefined;

    const paymentText = (waModal.paymentMethod === 'SPLIT' && splitObj)
      ? `PAID VIA SPLIT (Cash ₹${splitObj.cash} + UPI ₹${splitObj.upi})`
      : `PAID VIA ${waModal.paymentMethod}`;

    const text = formatBillWhatsAppMessage({
      tableName: tableNumber.match(/^(Swiggy|Zomato|Takeaway)/i) ? tableNumber : `Table ${tableNumber}`,
      orderIds,
      grandTotal,
      paymentText,
      subtotal,
      tax: gst
    });

    // Mark paid & close modal before handoff so state is clean
    markPaid(
      tableNumber, 
      groupOrders.map((o: any) => o.id), 
      waModal.paymentMethod, 
      cleanPhone,
      { subtotal, discount, discountFromGrand: true, gst, serviceCharge, grandTotal },
      splitObj
    );
    setWaModal({ isOpen: false, data: null, paymentMethod: null });
    setWaPhone('');

    // Open WhatsApp without blank tab
    openWhatsApp(cleanPhone, text);
  };

  const handleSkipWa = () => {
    if (!waModal.data || !waModal.paymentMethod) return;
    const { tableNumber, groupOrders, grandTotal, subtotal, discount, gst, serviceCharge } = waModal.data;
    const splitObj = waModal.paymentMethod === 'SPLIT' 
      ? { cash: splitCashAmt, upi: Math.max(0, grandTotal - splitCashAmt) } 
      : undefined;

    markPaid(
      tableNumber, 
      groupOrders.map((o: any) => o.id), 
      waModal.paymentMethod,
      undefined,
      { subtotal, discount, discountFromGrand: true, gst, serviceCharge, grandTotal },
      splitObj
    );
    setWaModal({ isOpen: false, data: null, paymentMethod: null });
    setWaPhone('');
  };

  // Filtered Menu Items
  const normalizedSearch = searchQuery.trim().toLowerCase();
  const exactShortCodeMatch = normalizedSearch
    ? menuItems.find(item =>
        String(item.short_code || "").toLowerCase() === normalizedSearch ||
        String(item.short_code_2 || "").toLowerCase() === normalizedSearch
      )
    : undefined;
  const filteredMenuItems = menuItems.filter(item => {
    const matchesCategory = activeCategory === "ALL" || item.category === activeCategory;
    const matchesSearch = !normalizedSearch ||
      item.name.toLowerCase().includes(normalizedSearch) ||
      String(item.short_code || "").toLowerCase().includes(normalizedSearch) ||
      String(item.short_code_2 || "").toLowerCase().includes(normalizedSearch);
    const matchesVeg = vegFilter === "ALL" 
      ? true 
      : vegFilter === "VEG" 
      ? item.isVeg 
      : !item.isVeg;
    return (matchesCategory || exactShortCodeMatch?.id === item.id) && matchesSearch && matchesVeg;
  }).sort((a, b) => {
    const aExact = exactShortCodeMatch?.id === a.id ? 1 : 0;
    const bExact = exactShortCodeMatch?.id === b.id ? 1 : 0;
    return bExact - aExact;
  });

  const handleSearchKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      if (filteredMenuItems.length > 0) {
        event.preventDefault();
        setHighlightedMenuIndex(0);
        searchInputRef.current?.blur();
      }
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      setSearchQuery("");
      setHighlightedMenuIndex(null);
      return;
    }
    if (event.key !== "Enter") return;
    if (!normalizedSearch && lastAddedCartKeyRef.current && cart[lastAddedCartKeyRef.current]) {
      event.preventDefault();
      addToCart(cart[lastAddedCartKeyRef.current].item);
      return;
    }
    const topMatch = exactShortCodeMatch || (filteredMenuItems.length === 1 ? filteredMenuItems[0] : undefined);
    if (!topMatch) return;
    event.preventDefault();
    addToCart(topMatch);
    setSearchQuery("");
  };

  useEffect(() => {
    setHighlightedMenuIndex(null);
  }, [searchQuery, activeCategory, vegFilter, selectedTable, activeView]);

  useEffect(() => {
    if (highlightedMenuIndex === null) return;
    const item = filteredMenuItems[highlightedMenuIndex];
    if (!item) return;
    menuCardRefs.current[String(item.id)]?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [highlightedMenuIndex, filteredMenuItems]);

  useEffect(() => {
    if ((!selectedTable && activeView !== 'quick_bill') || highlightedMenuIndex === null) return;
    const onMenuKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (filteredMenuItems.length === 0) return;

      if (e.key === "ArrowDown") {
        e.preventDefault();
        setHighlightedMenuIndex(prev => {
          const cur = prev ?? 0;
          return Math.min(cur + 1, filteredMenuItems.length - 1);
        });
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        if (highlightedMenuIndex <= 0) {
          setHighlightedMenuIndex(null);
          searchInputRef.current?.focus();
          searchInputRef.current?.select();
        } else {
          setHighlightedMenuIndex(highlightedMenuIndex - 1);
        }
      } else if (e.key === "Enter") {
        const item = filteredMenuItems[highlightedMenuIndex];
        if (!item) return;
        e.preventDefault();
        addToCart(item, true);
      } else if (e.key === "ArrowRight") {
        const item = filteredMenuItems[highlightedMenuIndex];
        if (!item) return;
        e.preventDefault();
        addToCart(item, true);
      } else if (e.key === "ArrowLeft") {
        const item = filteredMenuItems[highlightedMenuIndex];
        if (!item) return;
        e.preventDefault();
        removeFromCart(String(item.id));
      } else if (e.key === "Escape") {
        e.preventDefault();
        setHighlightedMenuIndex(null);
        setSearchQuery("");
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onMenuKeyDown);
    return () => window.removeEventListener("keydown", onMenuKeyDown);
  }, [selectedTable, activeView, highlightedMenuIndex, filteredMenuItems, menuNameSelections]);

  const handlePrintCurrentBill = async () => {
    let ordersToPrint = activeGroup ? [...activeGroup.orders] : [];
    const tableNum = activeGroup?.table || selectedTable || "";
    if (!tableNum) return;
    if (ordersToPrint.length === 0 && cartItemCount === 0) {
      toast.error("Please add at least 1 dish to print bill");
      return;
    }

    if (cartItemCount > 0 && tableNum) {
      const itemsPayload = Object.values(cart).map(c => ({
        id: c.item.id,
        name: c.item.name,
        price: c.item.price,
        qty: c.qty,
        station: c.item.station || "KITCHEN"
      }));
      if (cookingNotes.trim()) {
        itemsPayload.push({ id: "NOTE", name: `NOTE: ${cookingNotes.trim()}`, price: 0, qty: 1, station: "KITCHEN" });
      }
      try {
        const res = await fetch("/api/orders", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            table_number: tableNum,
            items: itemsPayload,
          })
        });
        const data = await res.json();
        if (!res.ok || !data.success) {
          toast.error(data.message || data.error || "Failed to add items to bill");
          return;
        }
        const newOrder = data.order || {
          id: data.id || Date.now(),
          table_number: tableNum,
          items: itemsPayload,
          total_amount: cartSubtotal,
          status: "received",
          created_at: new Date().toISOString()
        };
        ordersToPrint = [...ordersToPrint, newOrder];
        setCart({});
        setCookingNotes("");
        fetchOrders();
      } catch {
        toast.error("Failed to save items before printing bill");
        return;
      }
    }

    await printOfficialInvoice(
      tableNum,
      ordersToPrint,
      (activeGroup?.total || 0) + cartSubtotal,
      calculatedDiscount,
      gst,
      serviceCharge,
      grandTotal
    );
  };

  const shortcutHandlersRef = React.useRef({
    punchKotPrint: () => {},
    printBill: () => {},
    repeatLastItem: () => {},
  });
  shortcutHandlersRef.current = {
    punchKotPrint: () => {
      if (cartItemCount > 0 && !isPunching) {
        void handlePunchKOT();
      } else if (!isPunching) {
        toast.error("Please add at least 1 dish to punch KOT");
      }
    },
    printBill: () => {
      void handlePrintCurrentBill();
    },
    repeatLastItem: () => {
      const key = lastAddedCartKeyRef.current;
      if (key && cart[key]) {
        addToCart(cart[key].item);
      }
    },
  };

  useEffect(() => {
    if (!selectedTable && activeView !== 'quick_bill') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "F6" || e.key === "F3") {
        e.preventDefault();
        e.stopPropagation();
        if (e.repeat) return;
        shortcutHandlersRef.current.punchKotPrint();
        return;
      }
      if (e.key === "F2") {
        e.preventDefault();
        e.stopPropagation();
        if (e.repeat) return;
        shortcutHandlersRef.current.printBill();
        return;
      }
      if (e.key !== "Enter" || e.repeat) return;
      const tag = (document.activeElement as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || tag === "BUTTON") return;
      if (lastAddedCartKeyRef.current) {
        e.preventDefault();
        shortcutHandlersRef.current.repeatLastItem();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [selectedTable, activeView]);

  return (
    <StationSecurityGuard stationName="POS & Billing Desk" stationRole="Cashier & Counter Staff">
      <ApprovalRequests />
      <div className="h-screen h-[100dvh] overflow-hidden bg-[#F4F1EA] text-[#1E1B16] flex flex-col font-sans select-none">
        <audio ref={audioRef} src="https://actions.google.com/sounds/v1/alarms/digital_watch_alarm_long.ogg" preload="auto" />

        {/* TOP RESPONSIVE PETPOOJA PRO NAVIGATION BAR */}
        <header className="bg-[#1E1B16] text-white px-3 sm:px-4 py-2 sticky top-0 z-50 shadow-md border-b border-[#322c24] flex items-center justify-between gap-2">
          
          {/* Brand & Status */}
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-gradient-to-br from-[#A18D6D] to-[#6F624E] flex items-center justify-center font-black text-white text-sm sm:text-base shadow shrink-0">
              {BRAND.initials}
            </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap">
              <h1 className="font-playfair font-bold text-sm sm:text-base tracking-wide text-white truncate">
                {BRAND.name}
              </h1>
              <span className="text-[9px] sm:text-[10px] font-black uppercase tracking-wider bg-[#A18D6D]/30 text-[#e8d5b5] border border-[#A18D6D]/40 px-1.5 sm:px-2 py-0.5 rounded">
                POS
              </span>
            </div>
            <div className="flex items-center gap-1.5 text-[10px] sm:text-[11px] text-gray-400">
              {!isOnline ? (
                <span className="font-mono text-amber-300 font-black bg-amber-950/70 border border-amber-500/40 px-1.5 py-0.5 rounded">
                  ● OFFLINE{pendingSyncCount > 0 ? ` • ${pendingSyncCount} Pending` : ''}
                </span>
              ) : pendingSyncCount > 0 ? (
                <button
                  type="button"
                  onClick={async () => {
                    setIsSyncingOffline(true);
                    try {
                      const sent = await flushOfflineOps();
                      if (sent > 0) {
                        toast.success(`Synced ${sent} offline operation(s)!`);
                        fetchOrders();
                        fetchSettledOrders();
                      }
                    } finally {
                      setIsSyncingOffline(false);
                      setPendingSyncCount(pendingOfflineCount());
                    }
                  }}
                  className="font-mono text-sky-300 font-black bg-sky-950/70 border border-sky-500/40 px-1.5 py-0.5 rounded hover:bg-sky-900/70 transition"
                >
                  {isSyncingOffline ? `↻ SYNCING (${pendingSyncCount})...` : `↻ SYNC PENDING (${pendingSyncCount})`}
                </button>
              ) : (
                <span className="font-mono text-emerald-400 font-bold">● ONLINE</span>
              )}
              <span className="hidden sm:inline">•</span>
              <span className="font-mono text-gray-300 hidden sm:inline">{currentTime || "12:00 PM"}</span>
            </div>
          </div>
        </div>

        {/* DESKTOP VIEW MODE SELECTOR */}
        <div className="hidden lg:flex items-center p-1 bg-white/10 rounded-xl border border-white/15 text-xs font-bold">
          <button
            onClick={() => { setActiveView('tables'); setSelectedTable(null); }}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg transition ${
              activeView === 'tables' && !selectedTable ? "bg-white text-gray-900 shadow font-extrabold" : "text-gray-300 hover:text-white"
            }`}
          >
            <Layers size={14} />
            <span>Table Floor ({tablesList.length})</span>
          </button>
          <button
            onClick={() => {
              if (activeView === 'quick_bill' && selectedTable) {
                setActiveView('quick_bill');
              } else {
                setSelectedChannel('TAKEAWAY');
                setIsDeliveryChannelModalOpen(true);
              }
            }}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg transition ${
              activeView === 'quick_bill' ? "bg-white text-gray-900 shadow font-extrabold" : "text-gray-300 hover:text-white"
            }`}
          >
            <ShoppingBag size={14} />
            <span>Takeaway / Online</span>
          </button>
          <button
            onClick={() => { setActiveView('live_kots'); setSelectedTable(null); }}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg transition ${
              activeView === 'live_kots' ? "bg-white text-gray-900 shadow font-extrabold" : "text-gray-300 hover:text-white"
            }`}
          >
            <ChefHat size={14} />
            <span>Live KOTs ({orders.length})</span>
          </button>
          <button
            onClick={() => { setActiveView('register'); setSelectedTable(null); }}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg transition ${
              activeView === 'register' ? "bg-white text-gray-900 shadow font-extrabold" : "text-gray-300 hover:text-white"
            }`}
          >
            <Receipt size={14} />
            <span>Register ({settledOrders.length})</span>
          </button>
        </div>

        {/* RIGHT QUICK ACTIONS */}
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <button
            onClick={() => {
              const next = !audioEnabled;
              setAudioEnabled(next);
              if (typeof window !== 'undefined') localStorage.setItem('wb_pos_audio_enabled', String(next));
              if (next && audioRef.current) {
                audioRef.current.play().then(() => audioRef.current?.pause()).catch(() => {});
              }
            }}
            className={`p-1.5 sm:p-2 rounded-xl text-xs font-bold transition flex items-center gap-1.5 ${
              audioEnabled ? "bg-green-600/90 text-white shadow-sm" : "bg-red-500/20 text-red-300 border border-red-500/30"
            }`}
            title={audioEnabled ? "Alert Bell: ON (Click to Mute)" : "Alert Bell: MUTED (Click to Turn ON)"}
          >
            {audioEnabled ? <Bell size={14} /> : <BellOff size={14} />}
            <span className="hidden md:inline">{audioEnabled ? "Alerts: ON" : "Muted"}</span>
          </button>

          <button
            onClick={() => {
              setActiveView('live_kots');
              setSelectedTable(null);
            }}
            className={`hidden sm:flex p-1.5 sm:p-2 rounded-xl text-xs font-bold items-center gap-1.5 border transition ${
              activeView === 'live_kots'
                ? "bg-amber-600 text-white border-amber-500 shadow-sm"
                : "bg-white/10 hover:bg-white/20 text-white border-white/10"
            }`}
            title="View Live Kitchen Orders (KOTs) inside POS"
          >
            <ChefHat size={14} />
            <span className="hidden xl:inline">Live KOTs</span>
          </button>

          <a
            href="/captain"
            target="_blank"
            className="hidden sm:flex p-1.5 sm:p-2 bg-white/10 hover:bg-white/20 text-white rounded-xl text-xs font-bold items-center gap-1 border border-white/10"
            title="Waiter App"
          >
            <Smartphone size={14} />
            <span className="hidden xl:inline">Waiter</span>
          </a>

          <button
            onClick={() => setIsPrinterModalOpen(true)}
            className="p-1.5 sm:p-2 bg-white/10 hover:bg-white/20 text-amber-300 rounded-xl text-xs font-bold flex items-center gap-1 border border-white/10 transition"
            title="Printer Settings (Kitchen & Billing Counter)"
          >
            <Settings size={14} />
            <span className="hidden xl:inline">Printers</span>
          </button>

          <button
            onClick={() => lockCurrentStation()}
            className="p-1.5 sm:p-2 bg-red-500/20 hover:bg-red-500/30 active:scale-95 text-red-300 hover:text-red-200 rounded-xl text-xs font-bold flex items-center gap-1 border border-red-500/30 transition"
            title="Lock POS terminal immediately"
          >
            <Lock size={13} />
            <span className="hidden sm:inline">Lock</span>
          </button>

          <a
            href="/staff"
            className="p-1.5 sm:p-2 bg-white/10 hover:bg-white/20 active:scale-95 text-gray-300 hover:text-white rounded-xl text-xs font-bold flex items-center gap-1 border border-white/10 transition"
            title="Back to Stations Hub"
          >
            <span>Exit</span>
          </a>
        </div>
      </header>

      {/* MOBILE / TABLET PRIMARY VIEW SELECTOR BAR (100% FIT-TO-SCREEN 4-COL GRID) */}
      <nav className="lg:hidden grid grid-cols-4 bg-[#28241d] text-gray-300 text-[11px] font-bold p-1 gap-1 border-b border-black/20 shrink-0">
        <button
          onClick={() => { setActiveView('tables'); setSelectedTable(null); }}
          className={`py-1.5 px-0.5 rounded-lg text-center transition truncate ${activeView === 'tables' && !selectedTable ? "bg-white text-gray-900 shadow-xs font-extrabold" : "hover:text-white"}`}
        >
          Tables ({tablesList.length})
        </button>
        <button
          onClick={() => {
            if (activeView === 'quick_bill' && selectedTable) {
              setActiveView('quick_bill');
            } else {
              setSelectedChannel('TAKEAWAY');
              setIsDeliveryChannelModalOpen(true);
            }
          }}
          className={`py-1.5 px-0.5 rounded-lg text-center transition truncate ${activeView === 'quick_bill' ? "bg-white text-gray-900 shadow-xs font-extrabold" : "hover:text-white"}`}
        >
          Takeaway / Online
        </button>
        <button
          onClick={() => { setActiveView('live_kots'); setSelectedTable(null); }}
          className={`py-1.5 px-0.5 rounded-lg text-center transition truncate ${activeView === 'live_kots' ? "bg-white text-gray-900 shadow-xs font-extrabold" : "hover:text-white"}`}
        >
          KOTs ({orders.length})
        </button>
        <button
          onClick={() => { setActiveView('register'); setSelectedTable(null); }}
          className={`py-1.5 px-0.5 rounded-lg text-center transition truncate ${activeView === 'register' ? "bg-white text-gray-900 shadow-xs font-extrabold" : "hover:text-white"}`}
        >
          Register
        </button>
      </nav>

      {/* MAIN VIEW AREA */}
      <div className="flex-1 flex flex-col min-h-0 overflow-hidden relative">

        {/* ============================================================= */}
        {/* VIEW 1: DINE-IN TABLE FLOOR LAYOUT (When no table is selected) */}
        {/* ============================================================= */}
        {activeView === 'tables' && !selectedTable && (
          <div className="flex-1 overflow-y-auto p-3 sm:p-5 md:p-6 max-w-7xl mx-auto w-full space-y-3 sm:space-y-4 pb-28 sm:pb-12">
            
            {/* Top Filter & Section Bar */}
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5 bg-white p-2.5 sm:p-3 rounded-2xl border border-[#e8e1d6] shadow-xs">
              
              {/* Floor Section Selection */}
              {/* Mobile: Compact Native Dropdown (Zero cut-off) */}
              <div className="sm:hidden flex items-center gap-2 w-full">
                <div className="relative flex-1">
                  <select
                    value={selectedSection}
                    onChange={(e) => setSelectedSection(e.target.value)}
                    className="w-full bg-[#F4F1EA] text-gray-900 font-extrabold text-xs py-2 pl-3 pr-8 rounded-xl border border-[#e8e1d6] appearance-none focus:outline-none focus:ring-1 focus:ring-gray-900"
                  >
                    <option value="ALL">🏢 All Tables ({allTableNumbers.length})</option>
                    {sections.map(sec => (
                      <option key={sec.id} value={sec.id}>
                        📍 {sec.name} ({sec.tables.length})
                      </option>
                    ))}
                  </select>
                  <div className="absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none text-gray-500 text-xs">
                    ▼
                  </div>
                </div>
              </div>

              {/* Desktop / Tablet: Section Pills */}
              <div className="hidden sm:flex items-center gap-1.5 text-xs">
                <button
                  onClick={() => setSelectedSection("ALL")}
                  className={`px-3 py-1.5 rounded-xl font-bold transition whitespace-nowrap ${
                    selectedSection === "ALL"
                      ? "bg-[#1E1B16] text-white shadow-xs"
                      : "bg-[#F4F1EA] text-gray-700 hover:bg-[#e8e1d6]"
                  }`}
                >
                  All Tables ({allTableNumbers.length})
                </button>
                {sections.map(sec => (
                  <button
                    key={sec.id}
                    onClick={() => setSelectedSection(sec.id)}
                    className={`px-3 py-1.5 rounded-xl font-bold transition whitespace-nowrap ${
                      selectedSection === sec.id
                        ? "bg-[#1E1B16] text-white shadow-xs"
                        : "bg-[#F4F1EA] text-gray-700 hover:bg-[#e8e1d6]"
                    }`}
                  >
                    {sec.name} ({sec.tables.length})
                  </button>
                ))}
              </div>

              {/* Status Badges (4-col grid on mobile, flex on desktop - 100% Fit) */}
              <div className="grid grid-cols-4 gap-1 sm:flex sm:items-center sm:gap-1.5 w-full sm:w-auto text-[11px] sm:text-xs font-bold">
                <button
                  onClick={() => setStatusFilter("ALL")}
                  className={`py-1.5 px-1 sm:px-2.5 rounded-lg border text-center transition truncate ${
                    statusFilter === "ALL" ? "bg-gray-900 text-white border-gray-900 font-extrabold" : "bg-white text-gray-700 border-gray-200"
                  }`}
                >
                  All ({currentSectionTables.length})
                </button>
                <button
                  onClick={() => setStatusFilter("FREE")}
                  className={`py-1.5 px-0.5 sm:px-2.5 rounded-lg border text-center transition truncate flex items-center justify-center gap-1 ${
                    statusFilter === "FREE" ? "bg-emerald-600 text-white border-emerald-600 font-extrabold" : "bg-emerald-50 text-emerald-800 border-emerald-200"
                  }`}
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0"></span>
                  <span className="truncate">Free ({freeCount})</span>
                </button>
                <button
                  onClick={() => setStatusFilter("OCCUPIED")}
                  className={`py-1.5 px-0.5 sm:px-2.5 rounded-lg border text-center transition truncate flex items-center justify-center gap-1 ${
                    statusFilter === "OCCUPIED" ? "bg-blue-600 text-white border-blue-600 font-extrabold" : "bg-blue-50 text-blue-800 border-blue-200"
                  }`}
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-blue-500 shrink-0"></span>
                  <span className="truncate">Dining ({occupiedCount})</span>
                </button>
                <button
                  onClick={() => setStatusFilter("BILLING")}
                  className={`py-1.5 px-0.5 sm:px-2.5 rounded-lg border text-center transition truncate flex items-center justify-center gap-1 ${
                    statusFilter === "BILLING" ? "bg-amber-600 text-white border-amber-600 font-extrabold" : "bg-amber-50 text-amber-800 border-amber-200"
                  }`}
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0"></span>
                  <span className="truncate">Bill ({billingCount})</span>
                </button>
              </div>
            </div>

            {/* Online Aggregators & Parcel Quick Action Bar */}
            <div className="bg-[#1E1B16] text-white rounded-2xl p-3 sm:p-3.5 space-y-2.5 shadow-md border border-[#322c24]">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <div className="w-7 h-7 rounded-lg bg-[#A18D6D]/20 border border-[#A18D6D]/40 flex items-center justify-center text-[#A18D6D]">
                    <Bike size={16} />
                  </div>
                  <div>
                    <div className="text-xs font-black tracking-wide flex items-center gap-2">
                      <span>Online & Parcel Desk</span>
                      {deliveryGroups.length > 0 && (
                        <span className="bg-amber-400 text-gray-950 font-black text-[10px] px-2 py-0.5 rounded-full font-mono">
                          {deliveryGroups.length} Active
                        </span>
                      )}
                    </div>
                    <div className="text-[10px] text-gray-400">Swiggy • Zomato • Parcel Takeaway Orders</div>
                  </div>
                </div>

                {/* Quick Channel Buttons */}
                <div className="flex items-center gap-1.5 flex-wrap">
                  <button
                    onClick={() => {
                      const running = tablesList.filter(t => t.status !== "FREE");
                      const free = tablesList.filter(t => t.status === "FREE");
                      setMoveTableModal({
                        isOpen: true,
                        from: running[0]?.tableNumber || "",
                        to: free[0]?.tableNumber || "",
                      });
                    }}
                    className="px-2.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold flex items-center gap-1 transition shadow-xs"
                  >
                    <span>⇄ Move Table</span>
                  </button>
                  <button
                    onClick={() => { setSelectedChannel('TAKEAWAY'); setIsDeliveryChannelModalOpen(true); }}
                    className="px-2.5 py-1.5 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-xs font-bold flex items-center gap-1 transition shadow-xs"
                  >
                    <ShoppingBag size={13} />
                    <span>+ Takeaway</span>
                  </button>
                  <button
                    onClick={() => { setSelectedChannel('SWIGGY'); setIsDeliveryChannelModalOpen(true); }}
                    className="px-2.5 py-1.5 bg-[#FC8019] hover:bg-[#e06f14] text-white rounded-xl text-xs font-bold flex items-center gap-1 transition shadow-xs"
                  >
                    <Bike size={13} />
                    <span>+ Swiggy</span>
                  </button>
                  <button
                    onClick={() => { setSelectedChannel('ZOMATO'); setIsDeliveryChannelModalOpen(true); }}
                    className="px-2.5 py-1.5 bg-[#E23744] hover:bg-[#c92b37] text-white rounded-xl text-xs font-bold flex items-center gap-1 transition shadow-xs"
                  >
                    <Utensils size={13} />
                    <span>+ Zomato</span>
                  </button>
                </div>
              </div>

              {/* Active Delivery Orders Grid */}
              {deliveryGroups.length > 0 && (
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2 pt-1 border-t border-white/10">
                  {deliveryGroups.map((g: any) => {
                    const isSwiggy = g.table.toLowerCase().includes('swiggy');
                    const isZomato = g.table.toLowerCase().includes('zomato');
                    const isTakeaway = g.table.toLowerCase().includes('takeaway');

                    const badgeColor = isSwiggy 
                      ? 'bg-[#FC8019] text-white' 
                      : isZomato 
                      ? 'bg-[#E23744] text-white' 
                      : 'bg-amber-600 text-white';

                    const borderHover = isSwiggy 
                      ? 'border-[#FC8019]/40 hover:border-[#FC8019]' 
                      : isZomato 
                      ? 'border-[#E23744]/40 hover:border-[#E23744]' 
                      : 'border-amber-400/40 hover:border-amber-500';

                    return (
                      <button
                        key={g.table}
                        onClick={() => {
                          setSelectedTable(g.table);
                          setMobilePunchView('cart');
                          resetCart();
                        }}
                        className={`p-2.5 bg-white text-gray-900 border rounded-xl text-left shadow-xs flex justify-between items-center transition ${borderHover}`}
                      >
                        <div className="min-w-0 pr-1">
                          <div className="flex items-center gap-1 mb-0.5">
                            <span className={`text-[9px] font-black px-1.5 py-0.2 rounded uppercase ${badgeColor}`}>
                              {isSwiggy ? 'Swiggy' : isZomato ? 'Zomato' : 'Parcel'}
                            </span>
                          </div>
                          <div className="font-extrabold text-xs text-gray-900 truncate font-mono">
                            {g.table}
                          </div>
                          <div className="text-[10px] text-gray-500">{g.orders.length} KOTs</div>
                        </div>
                        <div className="text-right font-black text-xs text-gray-900 font-mono shrink-0">
                          ₹{g.total}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* 15 TABLE TILES GRID (GROUPED BY SECTION) */}
            <div className="space-y-3">
              {Array.from(
                filteredTables.reduce((acc, t) => {
                  const sec = t.sectionName || "Other";
                  if (!acc.has(sec)) acc.set(sec, []);
                  acc.get(sec)!.push(t);
                  return acc;
                }, new Map<string, typeof filteredTables>())
              ).map(([secName, secTables]) => (
                <div key={secName}>
                  <div className="text-[11px] font-black uppercase tracking-wider text-gray-700 bg-gray-200/80 px-2.5 py-1 rounded-lg mb-1.5 flex items-center justify-between">
                    <span>{secName}</span>
                    <span className="text-[10px] font-bold text-gray-500">{secTables.length}</span>
                  </div>
                  <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8 gap-1.5 sm:gap-2">
              {secTables.map(t => {
                const isFree = t.status === "FREE";
                const isOccupied = t.status === "OCCUPIED";
                const isBilling = t.status === "BILLING";

                return (
                  <button
                    key={t.tableNumber}
                    onClick={() => {
                      setSelectedTable(t.tableNumber);
                      setMobilePunchView(isFree ? 'menu' : 'cart');
                      resetCart();
                      setSearchQuery("");
                      setCookingNotes("");
                      setDiscountPercent(0);
                      setCustomDiscountAmt(0);
                    }}
                    className={`relative p-2 rounded-xl border-2 text-left flex flex-col justify-between transition-all active:scale-[0.98] shadow-xs h-[86px] sm:h-[92px] overflow-hidden group ${
                      isBilling
                        ? "bg-emerald-300 border-emerald-600 ring-2 ring-emerald-400 shadow-emerald-100"
                        : isOccupied
                        ? "bg-yellow-300 border-yellow-500 hover:bg-yellow-400/90 shadow-xs"
                        : "bg-white border-gray-200 hover:border-gray-400"
                    }`}
                  >
                    {/* Tile Top */}
                    <div className="flex items-start justify-between w-full gap-1">
                      <div>
                        <div className="flex items-center gap-1 flex-wrap">
                          <span className="text-sm sm:text-base font-black text-gray-900 font-mono leading-tight">
                            {formatPosTableLabel(t.tableNumber, t.sectionName)}
                          </span>
                        </div>
                        {isFree && (
                          <div className="flex items-center gap-1 mt-0.5">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-700"></span>
                            <span className="text-[9px] sm:text-[10px] font-bold text-emerald-950">Available</span>
                          </div>
                        )}
                      </div>

                      {/* Status Badges */}
                      {isBilling && (
                        <span className="text-[8px] sm:text-[9px] font-extrabold uppercase bg-emerald-700 text-white px-1.5 py-0.5 rounded-full shadow-xs shrink-0">
                          Bill
                        </span>
                      )}
                      {isOccupied && (
                        <span className="text-[8px] sm:text-[9px] font-bold uppercase bg-yellow-500 text-yellow-950 border border-yellow-600 px-1.5 py-0.5 rounded-full shrink-0">
                          Dining
                        </span>
                      )}
                    </div>

                    {/* Tile Middle / Running Data */}
                    {isOccupied && (
                      <div className="my-0.5 px-1.5 py-0.5 bg-yellow-200/80 rounded-md border border-yellow-500/50">
                        <div className="flex items-baseline justify-between leading-tight">
                          <span className="text-[9px] text-yellow-950 font-bold">{t.itemCount} Items · {t.elapsedMinutes}m</span>
                          <span className="text-xs font-black text-yellow-950 font-mono">₹{calcTableGrandTotal(t.total)}</span>
                        </div>
                      </div>
                    )}

                    {isBilling && (
                      <div className="my-0.5 px-1.5 py-0.5 bg-emerald-200/80 rounded-md border border-emerald-600/50">
                        <div className="flex items-baseline justify-between leading-tight">
                          <span className="text-[9px] text-emerald-950 font-bold">Bill Due</span>
                          <span className="text-xs font-black text-emerald-950 font-mono">₹{calcTableGrandTotal(t.total)}</span>
                        </div>
                      </div>
                    )}

                    {/* Tile Footer Action */}
                    {!isFree && (
                      <div className="pt-1 border-t border-black/10 flex items-center justify-center text-xs text-gray-800">
                        <div className="flex items-center gap-2" onClick={e => e.stopPropagation()}>
                          <span
                            role="button"
                            title="Open table"
                            onClick={() => {
                              setSelectedTable(t.tableNumber);
                              setMobilePunchView('cart');
                              resetCart();
                              setSearchQuery("");
                              setCookingNotes("");
                              setDiscountPercent(0);
                              setCustomDiscountAmt(0);
                            }}
                            className="p-1.5 rounded bg-white/80 hover:bg-white text-gray-800 border border-black/15 cursor-pointer"
                          >
                            <Eye size={14} />
                          </span>
                          {isBilling ? (
                            <span
                              role="button"
                              title="Settle & Clear Table"
                              onClick={() => {
                                const grp = tableGroups[t.tableNumber];
                                if (!grp) return;
                                const ac = billing.acEnabled ? acAmount(grp.total, billing) : 0;
                                const tax = Math.round((grp.total + ac) * 0.05);
                                const gTot = grp.total + ac + tax;
                                setCashTendered(gTot);
                                setWaModal({
                                  isOpen: true,
                                  paymentMethod: "CASH",
                                  data: {
                                    tableNumber: grp.table,
                                    groupOrders: grp.orders,
                                    grandTotal: gTot,
                                    subtotal: grp.total,
                                    discount: 0,
                                    gst: tax,
                                    serviceCharge: 0,
                                  },
                                });
                              }}
                              className="px-2.5 py-1 rounded bg-emerald-700 hover:bg-emerald-800 text-white font-bold text-[10px] cursor-pointer"
                            >
                              Settle
                            </span>
                          ) : (
                            <span
                              role="button"
                              title="Print Bill"
                              onClick={() => {
                                const grp = tableGroups[t.tableNumber];
                                if (!grp) return;
                                const ac = billing.acEnabled ? acAmount(grp.total, billing) : 0;
                                const tax = Math.round((grp.total + ac) * 0.05);
                                printOfficialInvoice(grp.table, grp.orders, grp.total, 0, tax, 0, grp.total + ac + tax);
                              }}
                              className="p-1.5 rounded bg-gray-900 hover:bg-black text-white cursor-pointer"
                            >
                              <Printer size={14} />
                            </span>
                          )}
                        </div>
                      </div>
                    )}
                  </button>
                );
              })}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* ============================================================= */}
        {/* VIEW 2: RESPONSIVE TOUCH POS PUNCHING & BILL TERMINAL          */}
        {/* ============================================================= */}
        {(selectedTable || activeView === 'quick_bill') && (
          <div className="flex-1 flex flex-col min-h-0 bg-white overflow-hidden">
            
            {/* MOBILE & TABLET SUB-HEADER & VIEW TOGGLE (< 1024px) */}
            <div className="lg:hidden bg-[#1E1B16] text-white px-3 py-2 border-b border-[#322c24] flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <button
                  onClick={() => handleBackFromTable(false)}
                  className="p-1.5 bg-white/10 hover:bg-white/20 active:scale-95 rounded-lg text-xs font-bold text-gray-200 shrink-0"
                  title="Back to tables"
                >
                  <ArrowLeft size={16} />
                </button>
                <div className="min-w-0">
                  <div className="font-mono font-black text-sm text-[#A18D6D] truncate">
                    {selectedTable?.startsWith("Takeaway") || selectedTable?.startsWith("Swiggy") || selectedTable?.startsWith("Zomato") 
                      ? selectedTable 
                      : formatPosTableLabel(selectedTable || "", getSectionNameForTable(selectedTable || "", sections))}
                  </div>
                  {activeGroup && (
                    <div className="text-[10px] text-gray-400 font-mono leading-none mt-0.5">
                      ₹{activeGroup.total} running
                    </div>
                  )}
                </div>
              </div>

              {/* Segmented Switcher on Mobile: Menu vs Cart */}
              <div className="flex items-center p-0.5 bg-white/10 rounded-xl text-xs font-bold shrink-0">
                <button
                  onClick={() => setMobilePunchView('menu')}
                  className={`px-2.5 py-1.5 rounded-lg transition flex items-center gap-1 text-xs ${
                    mobilePunchView === 'menu' ? 'bg-white text-gray-900 shadow-xs font-extrabold' : 'text-gray-300'
                  }`}
                >
                  <Utensils size={13} />
                  <span>Menu</span>
                </button>
                <button
                  onClick={() => setMobilePunchView('cart')}
                  className={`px-2.5 py-1.5 rounded-lg transition flex items-center gap-1 text-xs ${
                    mobilePunchView === 'cart' ? 'bg-[#A18D6D] text-white shadow-xs font-extrabold' : 'text-gray-300'
                  }`}
                >
                  <Receipt size={13} />
                  <span>
                    Docket{cartItemCount > 0 ? ` (${cartItemCount})` : ''}
                  </span>
                </button>
              </div>
            </div>

            {/* MAIN TWO-PANE BODY */}
            <div className="flex-1 flex flex-col lg:flex-row min-h-0 overflow-hidden">
              
              {/* --------------------------------------------------------- */}
              {/* PANE 1: MENU EXPLORER & QUICK TOUCH PUNCH                  */}
              {/* (Visible when mobilePunchView === 'menu' OR desktop lg:flex) */}
              {/* --------------------------------------------------------- */}
              <div className={`${mobilePunchView === 'menu' ? 'flex' : 'hidden'} lg:flex flex-1 flex-col border-r border-[#e8e1d6] min-h-0 overflow-hidden bg-[#FBF9F5]`}>
                
                {/* Search & Category Header */}
                <div className="p-2.5 sm:p-3.5 bg-white border-b border-[#e8e1d6] space-y-2 shrink-0">
                  <div className="flex items-center justify-between gap-2">
                    <button
                      onClick={() => handleBackFromTable(false)}
                      className="hidden lg:flex items-center gap-1 px-3 py-1.5 bg-gray-100 hover:bg-gray-200 border border-gray-200 rounded-xl text-xs font-bold text-gray-700 shadow-xs shrink-0"
                    >
                      <ArrowLeft size={14} /> Back
                    </button>

                    {/* Search Bar */}
                    <div className="relative flex-1">
                      <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={14} />
                      <input
                        ref={searchInputRef}
                        type="text"
                        autoFocus
                        placeholder="Search dishes or short code (e.g. mb, bc)..."
                        value={searchQuery}
                        onChange={e => setSearchQuery(e.target.value)}
                        onKeyDown={handleSearchKeyDown}
                        className="w-full pl-8 pr-7 py-2 text-xs bg-gray-50 border border-gray-200 rounded-xl focus:outline-none focus:ring-1 focus:ring-gray-900 font-medium"
                      />
                      {searchQuery && (
                        <button
                          onClick={() => setSearchQuery("")}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                        >
                          <X size={13} />
                        </button>
                      )}
                    </div>

                    {/* Veg / Non-Veg Quick Switcher */}
                    <div className="flex items-center p-0.5 bg-gray-100 rounded-xl text-xs font-bold shrink-0">
                      <button
                        onClick={() => setVegFilter("ALL")}
                        className={`px-2 py-1 rounded-lg transition text-[11px] ${vegFilter === "ALL" ? "bg-white text-gray-900 shadow-xs" : "text-gray-600"}`}
                      >
                        All
                      </button>
                      <button
                        onClick={() => setVegFilter("VEG")}
                        className={`px-2 py-1 rounded-lg transition text-[11px] flex items-center gap-1 ${vegFilter === "VEG" ? "bg-green-600 text-white shadow-xs" : "text-green-700"}`}
                      >
                        <span className="w-1.5 h-1.5 rounded-full bg-green-500"></span> Veg
                      </button>
                      <button
                        onClick={() => setVegFilter("NON_VEG")}
                        className={`px-2 py-1 rounded-lg transition text-[11px] flex items-center gap-1 ${vegFilter === "NON_VEG" ? "bg-red-600 text-white shadow-xs" : "text-red-700"}`}
                      >
                        <span className="w-1.5 h-1.5 rounded-full bg-red-500"></span> Non
                      </button>
                    </div>
                  </div>

                  {/* Category Pills Bar */}
                  <div className="flex items-center gap-1.5 overflow-x-auto pb-1 text-xs">
                    {categories.map(cat => (
                      <button
                        key={cat}
                        onClick={() => setActiveCategory(cat)}
                        className={`px-2.5 py-1 rounded-xl font-bold whitespace-nowrap transition text-[11px] sm:text-xs ${
                          activeCategory === cat
                            ? "bg-[#1E1B16] text-white shadow-xs"
                            : "bg-gray-100 text-gray-700 hover:bg-gray-200"
                        }`}
                      >
                        {cat}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Dishes Grid */}
                <div className="flex-1 p-2.5 sm:p-3.5 pb-24 lg:pb-3.5 overflow-y-auto">
                  <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-2 sm:gap-2.5">
                    {filteredMenuItems.map((item, idx) => {
                      const inCartQty = Object.values(cart).filter(entry => String(entry.item.id) === String(item.id)).reduce((sum, entry) => sum + entry.qty, 0);
                      const nameChoices = getMenuNameChoices(item.name);
                      const isKeyboardFocused = highlightedMenuIndex === idx;

                      return (
                        <div
                          key={item.id}
                          ref={(el) => { menuCardRefs.current[String(item.id)] = el; }}
                          className={`p-2.5 sm:p-3 rounded-2xl border transition-all flex flex-col justify-between shadow-xs ${
                            isKeyboardFocused
                              ? "bg-blue-50/90 border-blue-600 ring-2 ring-blue-600 shadow-md"
                              : inCartQty > 0
                              ? "bg-amber-50/80 border-[#A18D6D] ring-1 ring-[#A18D6D]"
                              : "bg-white border-gray-200 hover:border-gray-300"
                          }`}
                        >
                          <div>
                            <div className="flex items-start justify-between gap-1 mb-1">
                              <span className={`w-3.5 h-3.5 border flex items-center justify-center shrink-0 mt-0.5 ${
                                item.isVeg ? "border-green-600" : "border-red-600"
                              }`}>
                                <span className={`w-1.5 h-1.5 rounded-full ${
                                  item.isVeg ? "bg-green-600" : "bg-red-600"
                                }`}></span>
                              </span>
                              <span className="text-[9px] font-bold text-gray-400 uppercase truncate">
                                {item.category}
                              </span>
                            </div>

                            <div className="font-extrabold text-xs sm:text-sm text-gray-900 leading-tight">
                              {item.name}
                            </div>
                            {nameChoices.length > 0 && (
                              <select
                                value={menuNameSelections[item.id] || ""}
                                onChange={(event) => setMenuNameSelections(prev => ({ ...prev, [item.id]: event.target.value }))}
                                className="mt-1.5 w-full rounded-lg border border-[#d8cbb7] bg-white px-2 py-1.5 text-[10px] font-bold text-gray-800"
                                aria-label={`Choose ${item.name} option`}
                              >
                                <option value="">Choose option</option>
                                {nameChoices.map(choice => <option key={choice} value={choice}>{choice}</option>)}
                              </select>
                            )}
                            {(item.short_code || item.short_code_2) && (
                              <span className="inline-flex mt-1 text-[9px] font-mono font-bold text-gray-500 bg-gray-100 px-1.5 py-0.5 rounded">
                                [{String(item.short_code || item.short_code_2).toUpperCase()}]
                              </span>
                            )}
                          </div>

                          <div className="flex items-center justify-between mt-2.5 pt-2 border-t border-gray-100">
                            <span className="font-black text-xs sm:text-sm font-mono text-[#A18D6D]">
                              ₹{item.price}
                            </span>

                            {inCartQty > 0 ? (
                              <div className="flex items-center gap-1 bg-gray-900 text-white rounded-xl p-0.5 shadow-xs">
                                <button
                                  onClick={() => removeFromCart(item.id)}
                                  className="w-6 h-6 flex items-center justify-center hover:bg-white/20 rounded-lg active:scale-90"
                                >
                                  <Minus size={12} />
                                </button>
                                <span className="font-mono font-black text-xs w-4 text-center">
                                  {inCartQty}
                                </span>
                                <button
                                  onClick={() => addToCart(item)}
                                  className="w-6 h-6 flex items-center justify-center hover:bg-white/20 rounded-lg active:scale-90"
                                >
                                  <Plus size={12} />
                                </button>
                              </div>
                            ) : (
                              <button
                                onClick={() => addToCart(item)}
                                className="px-2.5 py-1 bg-gray-100 hover:bg-gray-200 text-gray-900 font-extrabold text-xs rounded-xl transition active:scale-95 border border-gray-200"
                              >
                                + ADD
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* MOBILE FLOATING CART BAR (Shown when items in cart on mobile) */}
                {(cartItemCount > 0 || (activeGroup && activeGroup.total > 0)) && (
                  <div className="lg:hidden p-3 bg-[#1E1B16] text-white border-t border-[#3a332a] shadow-2xl z-40 shrink-0">
                    <div className="flex items-center justify-between gap-2 max-w-full">
                      <div className="min-w-0">
                        <span className="text-[11px] text-gray-400 font-bold block truncate">
                          {cartItemCount > 0 ? `${cartItemCount} New Item${cartItemCount > 1 ? 's' : ''}` : 'Running Orders'} • {formatPosTableLabel(selectedTable || "", getSectionNameForTable(selectedTable || "", sections))}
                        </span>
                        <span className="text-lg font-black font-mono text-[#e8d5b5]">
                          ₹{combinedSubtotal}
                        </span>
                      </div>
                      <button
                        onClick={() => setMobilePunchView('cart')}
                        className="px-3.5 py-2.5 bg-[#A18D6D] hover:bg-[#8e7a5c] text-white text-xs font-black uppercase tracking-wider rounded-xl shadow-md flex items-center gap-1.5 shrink-0 active:scale-95 transition"
                      >
                        <span>View Docket</span>
                        <ChevronRight size={14} />
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* --------------------------------------------------------- */}
              {/* PANE 2: THE LIVE KOT TICKET & BILL DOCKET                  */}
              {/* (Visible when mobilePunchView === 'cart' OR desktop lg:flex) */}
              {/* --------------------------------------------------------- */}
              <div className={`${mobilePunchView === 'cart' ? 'flex' : 'hidden'} lg:flex flex-1 w-full lg:w-[380px] xl:w-[420px] max-w-full flex-col bg-white border-t lg:border-t-0 shadow-lg min-h-0 h-full overflow-hidden`}>
                
                {/* Desktop Ticket Header */}
                <div className="p-3 bg-[#1E1B16] text-white space-y-2 shrink-0 relative">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      {/* Tap the table name to jump to another table without going back (cart is kept) */}
                      <button
                        onClick={() => setIsTablePickerOpen(o => !o)}
                        className="flex items-center gap-1.5 text-base sm:text-lg font-black font-mono text-[#A18D6D] hover:text-[#e8d5b5] bg-white/5 hover:bg-white/10 rounded-lg px-2 py-0.5 transition"
                        title="Switch table"
                      >
                        <span>
                          {selectedTable?.startsWith("Takeaway") || selectedTable?.startsWith("Swiggy") || selectedTable?.startsWith("Zomato") 
                            ? selectedTable 
                            : formatPosTableLabel(selectedTable || "", getSectionNameForTable(selectedTable || "", sections))}
                        </span>
                        <span className="text-[10px] font-sans font-bold text-gray-300">⇄ Switch ▾</span>
                      </button>
                      {activeGroup && (
                        <span className="text-[10px] font-bold bg-blue-500/20 text-blue-300 border border-blue-500/30 px-2 py-0.5 rounded">
                          ₹{activeGroup.total} Running
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5">
                      {activeGroup && (
                        <button
                          onClick={() => setIsShiftModalOpen(true)}
                          className="p-1.5 bg-white/10 hover:bg-white/20 rounded-lg text-xs font-bold text-gray-300"
                          title="Shift Table"
                        >
                          <RotateCcw size={13} />
                        </button>
                      )}
                      <button
                        onClick={() => handleBackFromTable(true)}
                        className="p-1.5 bg-white/10 hover:bg-white/20 rounded-lg text-xs font-bold text-gray-300"
                        title="Close Table"
                      >
                        <X size={14} />
                      </button>
                    </div>
                  </div>

                  {isTablePickerOpen && (
                    <div className="absolute left-2 right-2 top-full mt-1 z-40 rounded-2xl bg-white text-gray-900 shadow-2xl border border-gray-200 p-3">
                      <div className="flex items-center justify-between mb-2">
                        <span className="text-xs font-black">Switch to table <span className="font-medium text-gray-500">(items in your cart move with you)</span></span>
                        <button onClick={() => setIsTablePickerOpen(false)} className="text-gray-400 hover:text-gray-700 text-sm font-black px-1">✕</button>
                      </div>
                      <div className="grid grid-cols-5 gap-1.5 max-h-56 overflow-y-auto">
                        {tablesList.map(t => (
                          <button
                            key={t.tableNumber}
                            onClick={() => {
                              setIsTablePickerOpen(false);
                              if (t.tableNumber !== selectedTable) {
                                setSelectedTable(t.tableNumber);
                                toast.success(`Table ${t.tableNumber}${cartItemCount > 0 ? ' — cart kept' : ''}`, { duration: 1000 });
                              }
                            }}
                            className={`rounded-lg py-2 text-xs font-black border-2 transition active:scale-95 ${
                              t.tableNumber === selectedTable ? 'border-[#1E1B16] bg-[#1E1B16] text-white' :
                              t.status === 'FREE' ? 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100' :
                              t.status === 'BILLING' ? 'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100' :
                              'border-blue-300 bg-blue-50 text-blue-800 hover:bg-blue-100'
                            }`}
                            title={t.status === 'FREE' ? 'Free' : t.status === 'BILLING' ? 'Bill requested' : 'Running'}
                          >
                            {t.tableNumber}
                          </button>
                        ))}
                      </div>
                      <div className="flex gap-3 mt-2 text-[10px] font-bold text-gray-500">
                        <span><span className="inline-block w-2 h-2 rounded-full bg-emerald-400 mr-1" />Free</span>
                        <span><span className="inline-block w-2 h-2 rounded-full bg-blue-400 mr-1" />Running</span>
                        <span><span className="inline-block w-2 h-2 rounded-full bg-amber-400 mr-1" />Bill</span>
                      </div>
                    </div>
                  )}

                  {/* Mobile Shortcut to add more dishes or Print Bill */}
                  <div className="lg:hidden flex justify-between items-center pt-1.5 border-t border-white/10 gap-2">
                    <button
                      onClick={() => setMobilePunchView('menu')}
                      className="text-xs text-[#e8d5b5] font-bold flex items-center gap-1 hover:underline truncate"
                    >
                      <Plus size={13} /> Add Dishes
                    </button>
                    {activeGroup && activeGroup.orders.length > 0 && (
                      <button
                        onClick={() => {
                          printOfficialInvoice(
                            activeGroup?.table,
                            activeGroup.orders,
                            activeGroup.total,
                            calculatedDiscount,
                            gst,
                            serviceCharge,
                            grandTotal
                          );
                        }}
                        className="px-3 py-1 bg-amber-500 hover:bg-amber-600 active:scale-95 text-white font-extrabold text-xs rounded-lg shadow flex items-center gap-1.5 shrink-0 transition"
                      >
                        <Printer size={13} /> Print Bill
                      </button>
                    )}
                  </div>

                  {/* Captain & Pax Selectors */}
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div>
                      <label className="text-[10px] text-gray-400 block mb-0.5">Captain / Steward</label>
                      <select
                        value={selectedCaptain}
                        onChange={e => setSelectedCaptain(e.target.value)}
                        className="w-full bg-white/10 text-white rounded-lg p-1 text-xs font-bold border border-white/20 focus:outline-none"
                      >
                        {captainsList.map(c => <option key={c} value={c} className="bg-gray-900">{c}</option>)}
                      </select>
                    </div>
                    <div>
                      <label className="text-[10px] text-gray-400 block mb-0.5">Guest Pax Count</label>
                      <select
                        value={guestPax}
                        onChange={e => setGuestPax(Number(e.target.value))}
                        className="w-full bg-white/10 text-white rounded-lg p-1 text-xs font-bold border border-white/20 focus:outline-none"
                      >
                        {[1, 2, 3, 4, 5, 6, 8, 10, 12].map(p => <option key={p} value={p} className="bg-gray-900">{p} Guests</option>)}
                      </select>
                    </div>
                  </div>
                </div>

                {/* Scrollable Middle: Running KOTs, New Cart Items & Discount Engine */}
                <div className="flex-1 p-3 overflow-y-auto space-y-3 bg-gray-50/50">
                  
                  {/* 1. RUNNING KOTs (If already sent to kitchen) */}
                  {activeGroup && activeGroup.orders.length > 0 && (() => {
                    const mergedList = mergeRunningOrderItems(activeGroup.orders);
                    const modCount = Object.keys(pendingKotMods[selectedTable!]?.changes || {}).length;

                    const recordModification = (
                      it: { name: string; price: number; qty: number; note?: string; lastOrdNumber: string | number; lastItemQty: number },
                      mode: "minus" | "cancel",
                    ) => {
                      if (!selectedTable) return;
                      const key = `${it.name}::${it.price}`;
                      const delta = mode === "minus" ? 1 : it.lastItemQty;
                      const nextQty = Math.max(0, roundQty(it.qty - delta));
                      setPendingKotMods((prev) => {
                        const existingTable = prev[selectedTable] || {
                          orderNumber: it.lastOrdNumber,
                          changes: {},
                        };
                        const prevChange = existingTable.changes[key];
                        return {
                          ...prev,
                          [selectedTable]: {
                            orderNumber: it.lastOrdNumber || existingTable.orderNumber,
                            changes: {
                              ...existingTable.changes,
                              [key]: {
                                name: it.name,
                                price: it.price,
                                oldQty: prevChange ? prevChange.oldQty : it.qty,
                                newQty: nextQty,
                                note: it.note || prevChange?.note,
                              },
                            },
                          },
                        };
                      });
                    };

                    return (
                      <div className="bg-white p-2.5 rounded-2xl border border-blue-200 shadow-xs space-y-2">
                        <div className="flex items-center justify-between gap-2 text-xs font-black text-blue-900 border-b border-gray-100 pb-1">
                          <span className="flex items-center gap-1">
                            <Utensils size={13} className="text-blue-600" />
                            Running in Kitchen ({activeGroup.orders.length} KOTs)
                          </span>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => selectedTable && handlePrintModifiedKot(selectedTable, activeGroup.orders, mergedList)}
                              className={`flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] font-black transition cursor-pointer ${
                                modCount > 0
                                  ? "bg-amber-500 hover:bg-amber-600 text-white shadow-xs"
                                  : "bg-gray-100 hover:bg-gray-200 text-gray-700"
                              }`}
                              title="Print MODIFIED/UPDATED KOT slip"
                            >
                              <Printer size={11} />
                              {modCount > 0 ? `Print Modified KOT (${modCount})` : "Modified KOT"}
                            </button>
                            <span className="font-mono text-blue-950 font-bold">₹{activeGroup.total}</span>
                          </div>
                        </div>

                        <div className="space-y-1 max-h-40 overflow-y-auto bg-blue-50/40 p-2 rounded-xl">
                          {mergedList.map((it, idx) => (
                            <div key={idx} className="flex justify-between items-center text-gray-800 text-[11px] py-0.5">
                              <span>{it.qty}x {it.name}</span>
                              <span className="flex items-center gap-2">
                                <span className="font-mono font-bold">₹{roundMoney(it.price * it.qty)}</span>
                                <span className="flex items-center gap-1 shrink-0">
                                  <button title="Add 1 more (new KOT)" onClick={() => addToCart({ id: it.lastItemId, name: it.name, price: it.price })} className="w-5 h-5 rounded bg-emerald-100 text-emerald-800 font-black leading-none">+</button>
                                  {["received","pending","preparing","ready","served","billing"].includes(it.lastOrdStatus) && it.qty > 1 && (
                                    <button
                                      title="Reduce quantity by 1"
                                      onClick={async () => {
                                        const r = await editOrderItem(it.lastOrdId, it.lastItemId, it.name, it.lastItemQty, 'minus');
                                        if (r.ok) recordModification(it, 'minus');
                                        if (r.message) toast(r.message);
                                        fetchOrders();
                                      }}
                                      className="w-5 h-5 rounded bg-amber-100 text-amber-800 font-black leading-none"
                                    >−</button>
                                  )}
                                  {["received","pending","preparing","ready","served","billing"].includes(it.lastOrdStatus) && (
                                    <button
                                      title="Cancel this item"
                                      onClick={async () => {
                                        const r = await editOrderItem(it.lastOrdId, it.lastItemId, it.name, it.lastItemQty, 'cancel');
                                        if (r.ok) recordModification(it, 'cancel');
                                        if (r.message) toast(r.message);
                                        fetchOrders();
                                      }}
                                      className="w-5 h-5 rounded bg-red-100 text-red-700 font-black leading-none"
                                    >✕</button>
                                  )}
                                </span>
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })()}

                  {/* 2. NEW ITEMS CART */}
                  <div className="bg-white p-2.5 rounded-2xl border border-[#e8e1d6] shadow-xs space-y-2">
                    <div className="flex items-center justify-between text-xs font-black text-gray-900 border-b border-gray-100 pb-1">
                      <span>New Items to Punch ({cartItemCount})</span>
                      {cartItemCount > 0 && (
                        <button
                          onClick={resetCart}
                          className="text-[10px] text-red-600 font-bold hover:underline"
                        >
                          Clear
                        </button>
                      )}
                    </div>

                    {cartItems.length === 0 ? (
                      <div className="py-4 text-center text-gray-400 text-xs">
                        No new dishes in cart.<br />
                        <button
                          onClick={() => setMobilePunchView('menu')}
                          className="mt-2 text-blue-600 font-bold underline inline-flex items-center gap-1"
                        >
                          <Plus size={13} /> Browse Menu
                        </button>
                      </div>
                    ) : (
                      <div className="space-y-1.5 max-h-44 overflow-y-auto">
                        {cartItems.map(c => (
                          <div key={c.item._cartKey || c.item.id} className="flex items-center justify-between text-xs py-1 border-b border-gray-50">
                            <div className="flex-1 pr-2">
                              <div className="font-bold text-gray-900 truncate">{c.item.name}</div>
                              <div className="flex items-center gap-1 text-[10px] text-gray-500 font-mono mt-0.5">
                                <span>₹</span>
                                <input
                                  type="number"
                                  min="0"
                                  step="any"
                                  value={c.item.price}
                                  onChange={e => {
                                    const newPrice = Math.max(0, Number(e.target.value) || 0);
                                    const key = c.item._cartKey || String(c.item.id);
                                    setCart(prev => prev[key] ? { ...prev, [key]: { ...prev[key], item: { ...prev[key].item, price: newPrice } } } : prev);
                                  }}
                                  className="w-14 px-1 py-0.5 bg-gray-50 border border-gray-200 rounded text-[10px] font-mono font-bold text-gray-800 focus:outline-none focus:ring-1 focus:ring-gray-400"
                                />
                                <span>each</span>
                              </div>
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              <div className="flex items-center gap-1 bg-gray-100 rounded-lg p-0.5">
                                <button
                                  onClick={() => removeFromCart(c.item.id, c.item.name)}
                                  className="w-5 h-5 flex items-center justify-center hover:bg-gray-200 rounded text-gray-700"
                                >
                                  -
                                </button>
                                <input
                                  type="text"
                                  inputMode="decimal"
                                  value={qtyDrafts[c.item._cartKey || String(c.item.id)] ?? String(c.qty)}
                                  onChange={e => {
                                    const key = c.item._cartKey || String(c.item.id);
                                    const raw = e.target.value;
                                    if (!/^\d*(\.\d{0,3})?$/.test(raw)) return;
                                    setQtyDrafts(prev => ({ ...prev, [key]: raw }));
                                    const val = parseFloat(raw);
                                    if (Number.isFinite(val) && val > 0) {
                                      const rounded = roundQty(val);
                                      setCart(prev => prev[key] ? { ...prev, [key]: { ...prev[key], qty: rounded } } : prev);
                                    }
                                  }}
                                  onBlur={() => {
                                    const key = c.item._cartKey || String(c.item.id);
                                    setQtyDrafts(prev => {
                                      const copy = { ...prev };
                                      delete copy[key];
                                      return copy;
                                    });
                                  }}
                                  className="w-12 px-1 py-0.5 bg-white border border-gray-200 rounded font-mono font-bold text-center text-xs focus:outline-none focus:ring-1 focus:ring-gray-400"
                                />
                                <button
                                  onClick={() => addToCart(c.item)}
                                  className="w-5 h-5 flex items-center justify-center hover:bg-gray-200 rounded text-gray-700"
                                >
                                  +
                                </button>
                              </div>
                              <span className="font-mono font-black text-gray-900 w-12 text-right">
                                ₹{roundMoney(c.item.price * c.qty)}
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Quick Kitchen Cooking Tags */}
                    {cartItemCount > 0 && (
                      <div className="pt-2 border-t border-gray-100 space-y-1.5">
                        <div className="flex flex-wrap gap-1">
                          {["Extra Spicy", "Jain / No Onion", "Less Oil", "Crispy", "Extra Butter"].map(tag => (
                            <button
                              key={tag}
                              type="button"
                              onClick={() => setCookingNotes(prev => prev ? `${prev}, ${tag}` : tag)}
                              className="text-[9px] font-bold bg-gray-100 hover:bg-gray-200 text-gray-700 px-1.5 py-0.5 rounded transition"
                            >
                              +{tag}
                            </button>
                          ))}
                        </div>
                        <input
                          type="text"
                          placeholder="Cooking instruction (e.g. less salt)..."
                          value={cookingNotes}
                          onChange={e => setCookingNotes(e.target.value)}
                          className="w-full text-xs p-1.5 bg-gray-50 border border-gray-200 rounded-xl focus:outline-none"
                        />
                      </div>
                    )}
                  </div>

                  {/* 3. DISCOUNT & CHARGES CONTROLS */}
                  {combinedSubtotal > 0 && (
                    <div className="bg-white p-2.5 rounded-2xl border border-gray-200 shadow-xs space-y-2 text-xs">
                      <div className="flex items-center justify-between font-bold text-gray-700">
                        <span>Discount Voucher</span>
                        <span className="text-[#A18D6D] font-mono">
                          {calculatedDiscount > 0
                            ? discountMode === "percent"
                              ? `${discountPercent}% Off`
                              : `₹${calculatedDiscount} Off`
                            : "None"}
                        </span>
                      </div>

                      <div className="grid grid-cols-2 gap-1 p-0.5 bg-gray-100 rounded-xl">
                        <button
                          type="button"
                          onClick={() => setDiscountMode("percent")}
                          className={`py-1.5 rounded-lg font-bold ${discountMode === "percent" ? "bg-white text-gray-900 shadow" : "text-gray-500"}`}
                        >
                          % (Percent)
                        </button>
                        <button
                          type="button"
                          onClick={() => setDiscountMode("flat")}
                          className={`py-1.5 rounded-lg font-bold ${discountMode === "flat" ? "bg-white text-gray-900 shadow" : "text-gray-500"}`}
                        >
                          ₹ (Flat Amount)
                        </button>
                      </div>

                      {discountMode === "percent" ? (
                        <div className="space-y-1.5">
                          <div className="grid grid-cols-5 gap-1 text-[11px] font-bold w-full max-w-full">
                            {[0, 5, 10, 15, 20].map(pct => (
                              <button
                                key={pct}
                                onClick={() => {
                                  setDiscountPercent(pct);
                                  setCustomDiscountAmt(0);
                                }}
                                className={`py-1.5 px-0.5 rounded-lg border text-center transition truncate text-[11px] ${
                                  discountPercent === pct
                                    ? "bg-gray-900 text-white border-gray-900 shadow-xs font-black"
                                    : "bg-gray-50 text-gray-700 border-gray-200 hover:bg-gray-100"
                                }`}
                              >
                                {pct === 0 ? "0%" : `${pct}%`}
                              </button>
                            ))}
                          </div>
                          <input
                            type="number"
                            min={0}
                            max={100}
                            value={discountPercent || ""}
                            onChange={e => setDiscountPercent(Math.min(100, Math.max(0, Number(e.target.value) || 0)))}
                            placeholder="Custom %"
                            className="w-full border border-gray-200 rounded-lg px-2 py-1.5 text-xs font-mono"
                          />
                        </div>
                      ) : (
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-gray-500">₹</span>
                          <input
                            type="number"
                            min={0}
                            max={discountableSubtotal}
                            value={customDiscountAmt || ""}
                            onChange={e =>
                              setCustomDiscountAmt(
                                Math.min(discountableSubtotal, Math.max(0, Number(e.target.value) || 0))
                              )
                            }
                            placeholder="0"
                            className="flex-1 border border-gray-200 rounded-lg px-2 py-1.5 text-xs font-mono"
                          />
                          <span className="text-[10px] text-gray-400">Max ₹{discountableSubtotal}</span>
                        </div>
                      )}

                      {billing.acEnabled && (
                        <div className="flex items-center justify-between pt-1 border-t border-gray-100">
                          <label className="text-gray-600 flex items-center gap-1.5 cursor-pointer text-[11px]">
                            <input type="checkbox" checked={applyAc} onChange={e => setApplyAc(e.target.checked)} className="rounded text-gray-900" />
                            <span>{billing.acLabel}{billing.acMode === 'percent' ? ` (${billing.acValue}%)` : ''}</span>
                          </label>
                          <span className="font-mono text-gray-500 text-[11px] shrink-0">₹{acFull}</span>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Financial Calculation Bar */}
                {combinedSubtotal > 0 && (
                  <div className="p-2.5 sm:p-3 bg-gray-50 border-t border-gray-200 space-y-1.5 text-xs shrink-0 max-w-full">
                    <div className="flex items-center justify-between text-gray-600 gap-2">
                      <span className="truncate">Subtotal</span>
                      <span className="font-mono font-bold shrink-0">₹{combinedSubtotal}</span>
                    </div>
                    {calculatedDiscount > 0 && (
                      <div className="flex items-center justify-between text-emerald-700 font-bold gap-2">
                        <span className="truncate">Discount ({discountPercent > 0 ? `${discountPercent}%` : 'Flat'})</span>
                        <span className="font-mono shrink-0">-₹{calculatedDiscount}</span>
                      </div>
                    )}
                    {acCharge > 0 && (
                      <div className="flex items-center justify-between text-gray-600 gap-2">
                        <span className="truncate text-[11px] sm:text-xs">{billing.acLabel}</span>
                        <span className="font-mono font-bold shrink-0">₹{acCharge}</span>
                      </div>
                    )}
                    <div className="flex items-center justify-between text-gray-600 gap-2">
                      <span className="truncate text-[11px] sm:text-xs">GST (5% • CGST+SGST)</span>
                      <span className="font-mono font-bold shrink-0">₹{gst}</span>
                    </div>
                    {serviceCharge > 0 && (
                      <div className="flex items-center justify-between text-gray-600 gap-2">
                        <span className="truncate text-[11px] sm:text-xs">Service Charge (5%)</span>
                        <span className="font-mono font-bold shrink-0">₹{serviceCharge}</span>
                      </div>
                    )}
                    <div className="flex items-center justify-between gap-2 pt-2 mt-1 border-t-2 border-gray-900">
                      <span className="font-black text-gray-950 text-sm sm:text-base">GRAND TOTAL</span>
                      <span className="font-black text-xl sm:text-2xl font-mono text-gray-950 shrink-0">₹{grandTotal}</span>
                    </div>
                  </div>
                )}

                {/* ACTION BUTTONS */}
                <div className="p-2.5 sm:p-3 bg-white border-t border-gray-200 space-y-2 shrink-0 max-w-full pb-6 sm:pb-3">
                  
                  {/* Punch KOT (if new items in cart) */}
                  {cartItemCount > 0 && (
                    <div className="flex flex-col sm:flex-row gap-2 w-full">
                      <button
                        onClick={() => handlePunchKOT()}
                        disabled={isPunching}
                        title="Punches this KOT and sends it to the Kitchen Printer (Shortcuts: F3 / F6)"
                        className="flex-1 py-3 px-3 bg-[#1E1B16] hover:bg-black text-white font-black text-xs uppercase tracking-wider rounded-xl transition shadow-md flex items-center justify-center gap-1.5 active:scale-[0.98] disabled:opacity-50"
                      >
                        <Send size={15} />
                        <span>{isPunching ? "Punching..." : "🔥 KOT & Print (F3 / F6)"}</span>
                      </button>
                      <button
                        onClick={() => handlePunchKOT(true)}
                        disabled={isPunching}
                        title="Save KOT without printing slip"
                        className="py-3 px-4 bg-amber-600 hover:bg-amber-700 text-white font-black text-xs uppercase tracking-wider rounded-xl transition shadow-md flex items-center justify-center gap-1.5 active:scale-[0.98] disabled:opacity-50 shrink-0"
                      >
                        <span>KOT Only</span>
                      </button>
                    </div>
                  )}

                  {/* Settle / Bill Print (if table has running orders or items in cart) */}
                  {((activeGroup && activeGroup.orders.length > 0) || (cartItemCount > 0 && activeView !== 'quick_bill')) && (
                    <div className="space-y-2">
                      <button
                        id="pos-print-bill-btn"
                        onClick={handlePrintCurrentBill}
                        className="w-full py-2 bg-gray-800 hover:bg-gray-900 text-white font-bold text-xs rounded-xl transition shadow-xs flex items-center justify-center gap-1.5"
                      >
                        <Printer size={14} /> Print Bill / Tax Invoice (F2)
                      </button>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                        <button
                          onClick={() => {
                            setCashTendered(grandTotal);
                            setWaModal({
                              isOpen: true,
                              data: {
                                tableNumber: activeGroup?.table,
                                groupOrders: activeGroup.orders,
                                subtotal: combinedSubtotal,
                                discount: calculatedDiscount,
                                gst,
                                serviceCharge,
                                acCharge,
                                grandTotal
                              },
                              paymentMethod: 'CASH'
                            });
                          }}
                          className="py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs uppercase rounded-xl transition shadow-md flex items-center justify-center gap-1"
                        >
                          <DollarSign size={14} /> Cash
                        </button>

                        <button
                          onClick={() => {
                            setWaModal({
                              isOpen: true,
                              data: {
                                tableNumber: activeGroup?.table,
                                groupOrders: activeGroup.orders,
                                subtotal: combinedSubtotal,
                                discount: calculatedDiscount,
                                gst,
                                serviceCharge,
                                acCharge,
                                grandTotal
                              },
                              paymentMethod: 'UPI'
                            });
                          }}
                          className="py-2.5 bg-purple-600 hover:bg-purple-700 text-white font-black text-xs uppercase rounded-xl transition shadow-md flex items-center justify-center gap-1"
                        >
                          <Smartphone size={14} /> UPI QR
                        </button>

                        <button
                          onClick={() => {
                            setSplitCashAmt(Math.round(grandTotal / 2));
                            setWaModal({
                              isOpen: true,
                              data: {
                                tableNumber: activeGroup?.table,
                                groupOrders: activeGroup.orders,
                                subtotal: combinedSubtotal,
                                discount: calculatedDiscount,
                                gst,
                                serviceCharge,
                                acCharge,
                                grandTotal
                              },
                              paymentMethod: 'SPLIT'
                            });
                          }}
                          className="py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-black text-xs uppercase rounded-xl transition shadow-md flex items-center justify-center gap-1"
                        >
                          <Split size={14} /> Split
                        </button>

                        <button
                          onClick={() => {
                            if (cartItems.length > 0) {
                              toast.error("Punch the new items before recording a due");
                              return;
                            }
                            setDueModal({
                              isOpen: true,
                              data: {
                                tableNumber: activeGroup?.table,
                                orderIds: activeGroup.orders.map((o: any) => o.id),
                                grandTotal,
                                discount: calculatedDiscount,
                                serviceChargeEnabled: applyServiceCharge,
                                acCharge: applyAc,
                                paymentMethod: 'CASH',
                              },
                            });
                            setDuePaidAmount("0");
                          }}
                          className="py-2.5 bg-amber-600 hover:bg-amber-700 text-white font-black text-xs uppercase rounded-xl transition shadow-md flex items-center justify-center gap-1"
                        >
                          <Clock size={14} /> Due
                        </button>
                      </div>

                      {/* Dedicated Online Settle Buttons */}
                      {activeGroup?.table?.toLowerCase().includes('swiggy') && (
                        <button
                          onClick={() => markPaid(
                            activeGroup?.table, 
                            activeGroup.orders.map((o: any) => o.id), 
                            'SWIGGY',
                            undefined,
                            { subtotal: combinedSubtotal, discount: calculatedDiscount, gst, serviceCharge, grandTotal }
                          )}
                          className="w-full py-2.5 bg-[#FC8019] hover:bg-[#e06f14] text-white font-black text-xs uppercase rounded-xl transition shadow-md flex items-center justify-center gap-1.5"
                        >
                          <Bike size={14} /> Settle Swiggy Paid (₹{grandTotal})
                        </button>
                      )}

                      {activeGroup?.table?.toLowerCase().includes('zomato') && (
                        <button
                          onClick={() => markPaid(
                            activeGroup?.table, 
                            activeGroup.orders.map((o: any) => o.id), 
                            'ZOMATO',
                            undefined,
                            { subtotal: combinedSubtotal, discount: calculatedDiscount, gst, serviceCharge, grandTotal }
                          )}
                          className="w-full py-2.5 bg-[#E23744] hover:bg-[#c92b37] text-white font-black text-xs uppercase rounded-xl transition shadow-md flex items-center justify-center gap-1.5"
                        >
                          <Utensils size={14} /> Settle Zomato Paid (₹{grandTotal})
                        </button>
                      )}
                    </div>
                  )}

                  {/* Quick Bill instant settle */}
                  {activeView === 'quick_bill' && cartItemCount > 0 && (
                    <div className="grid grid-cols-2 gap-2">
                      {selectedTable?.toLowerCase().includes('swiggy') ? (
                        <button
                          onClick={() => handleQuickBillInstantSettle('SWIGGY')}
                          disabled={isPunching}
                          className="col-span-2 py-2.5 bg-[#FC8019] hover:bg-[#e06f14] text-white font-black text-xs uppercase rounded-xl transition shadow-md flex items-center justify-center gap-1.5 disabled:opacity-50"
                        >
                          <Bike size={14} /> Instant Settle Swiggy Order
                        </button>
                      ) : selectedTable?.toLowerCase().includes('zomato') ? (
                        <button
                          onClick={() => handleQuickBillInstantSettle('ZOMATO')}
                          disabled={isPunching}
                          className="col-span-2 py-2.5 bg-[#E23744] hover:bg-[#c92b37] text-white font-black text-xs uppercase rounded-xl transition shadow-md flex items-center justify-center gap-1.5 disabled:opacity-50"
                        >
                          <Utensils size={14} /> Instant Settle Zomato Order
                        </button>
                      ) : (
                        <>
                          <button
                            onClick={() => handleQuickBillInstantSettle('CASH')}
                            disabled={isPunching}
                            className="py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs uppercase rounded-xl transition shadow-md flex items-center justify-center gap-1 disabled:opacity-50"
                          >
                            <DollarSign size={14} /> Settle Cash
                          </button>
                          <button
                            onClick={() => handleQuickBillInstantSettle('UPI')}
                            disabled={isPunching}
                            className="py-2.5 bg-purple-600 hover:bg-purple-700 text-white font-black text-xs uppercase rounded-xl transition shadow-md flex items-center justify-center gap-1 disabled:opacity-50"
                          >
                            <Smartphone size={14} /> Settle UPI
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ============================================================= */}
        {/* VIEW 3: LIVE KITCHEN MONITOR (KOT TRACKER)                     */}
        {/* ============================================================= */}
        {activeView === 'live_kots' && (
          <div className="flex-1 p-3 sm:p-5 md:p-6 overflow-y-auto max-w-7xl mx-auto w-full space-y-4 pb-28 sm:pb-12">
            <div className="flex items-center justify-between bg-white p-3.5 rounded-2xl border border-gray-200 flex-wrap gap-2">
              <div>
                <h2 className="text-base sm:text-lg font-black text-gray-900 flex items-center gap-2">
                  <ChefHat className="text-[#A18D6D]" size={18} /> Active Kitchen Tickets ({orders.length} KOTs)
                </h2>
                <p className="text-[11px] text-gray-500">Synced live with Kitchen Display System</p>
              </div>
              <div className="flex items-center gap-2">
                <a
                  href="/kitchen"
                  target="_blank"
                  className="hidden md:flex p-2 bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-800 rounded-xl text-xs font-bold items-center gap-1.5 transition"
                  title="Open Dedicated Screen for Kitchen Wall TV or Chef Tablet"
                >
                  <ExternalLink size={13} />
                  <span>Kitchen TV / Tablet View</span>
                </a>
                <button
                  onClick={fetchOrders}
                  className="p-2 bg-gray-100 hover:bg-gray-200 rounded-xl text-xs font-bold text-gray-700 flex items-center gap-1.5"
                >
                  <RefreshCw size={13} /> Refresh
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {orders.map(ord => {
                let items: any[] = [];
                try {
                  items = typeof ord.items === "string" ? JSON.parse(ord.items) : ord.items;
                } catch (e) {}

                const diffMs = new Date().getTime() - new Date(ord.created_at).getTime();
                const minsAgo = Math.max(1, Math.floor(diffMs / 60000));

                return (
                  <div key={ord.id} className="bg-white rounded-2xl border border-gray-200 p-3.5 shadow-xs space-y-2.5">
                    <div className="flex items-start justify-between border-b pb-2">
                      <div>
                        <span className="text-base font-black text-gray-900">
                          {String(ord.table_number || '').match(/^(Swiggy|Zomato|Takeaway)/i) ? ord.table_number : formatPosTableLabel(ord.table_number, getSectionNameForTable(ord.table_number, sections))}
                        </span>
                        <div className="text-[10px] text-gray-400 font-mono">
                          KOT #{ord.order_number || ord.id} • {minsAgo}m ago
                        </div>
                      </div>
                      <span className={`text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full ${
                        ord.status === "received" ? "bg-red-100 text-red-700" :
                        ord.status === "preparing" ? "bg-amber-100 text-amber-700" :
                        ord.status === "ready" ? "bg-emerald-100 text-emerald-700" : "bg-gray-100 text-gray-700"
                      }`}>
                        {ord.status}
                      </span>
                    </div>

                    <div className="space-y-1 max-h-36 overflow-y-auto text-xs">
                      {Array.isArray(items) && items.map((it, idx) => (
                        <div key={idx} className="flex justify-between py-0.5">
                          <span className={it.id === "NOTE" ? "text-amber-800 font-bold" : "text-gray-800 font-medium"}>
                            {it.id === "NOTE" ? `📝 ${it.name}` : `${it.qty}x ${it.name}`}
                          </span>
                          {it.id !== "NOTE" && <span className="font-mono text-gray-500">₹{roundMoney(Number(it.price) * Number(it.qty))}</span>}
                        </div>
                      ))}
                    </div>

                    <div className="pt-2 border-t flex justify-between items-center text-xs">
                      <span className="font-black text-gray-900 font-mono">Total: ₹{ord.total_amount}</span>
                      <button
                        onClick={() => {
                          setSelectedTable(ord.table_number);
                          setMobilePunchView('cart');
                          setActiveView('tables');
                        }}
                        className="text-blue-600 font-bold hover:underline"
                      >
                        View Table ➜
                      </button>
                    </div>
                  </div>
                );
              })}
              {orders.length === 0 && (
                <div className="col-span-full bg-white p-8 rounded-2xl border text-center text-gray-400 text-xs">
                  No active orders in kitchen right now.
                </div>
              )}
            </div>
          </div>
        )}

        {/* ============================================================= */}
        {/* VIEW 4: DAY REGISTER / SETTLED BILLS REPRINT                  */}
        {/* ============================================================= */}
        {activeView === 'register' && (() => {
          const registerMetrics = settledOrders.reduce((acc, ord) => {
            const fin = getSettledOrderFinancials(ord);
            acc.totalBills += 1;
            acc.totalGrandSales += fin.grandTotal;
            acc.totalNetSales += fin.netSubtotal;
            acc.totalGst += fin.gst;
            acc.totalServiceCharge += fin.serviceCharge;
            acc.totalTaxAndCharges += (fin.gst + fin.serviceCharge);
            if (fin.payMode === 'UPI') {
              acc.upiSales += fin.grandTotal;
            } else if (fin.payMode === 'SPLIT') {
              const cashPart = fin.splitCash !== undefined ? Number(fin.splitCash) : Math.round(fin.grandTotal / 2);
              const upiPart = fin.splitUpi !== undefined ? Number(fin.splitUpi) : Math.max(0, fin.grandTotal - cashPart);
              acc.cashSales += cashPart;
              acc.upiSales += upiPart;
            } else {
              acc.cashSales += fin.grandTotal;
            }
            return acc;
          }, {
            totalBills: 0,
            totalGrandSales: 0,
            totalNetSales: 0,
            totalGst: 0,
            totalServiceCharge: 0,
            totalTaxAndCharges: 0,
            cashSales: 0,
            upiSales: 0
          });

          return (
            <div className="flex-1 p-3 sm:p-5 md:p-6 overflow-y-auto max-w-7xl mx-auto w-full space-y-4 pb-28 sm:pb-12">
              
              {/* Day Sales & Tax Summary */}
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5 sm:gap-3">
                <div className="bg-white p-3 sm:p-4 rounded-2xl border border-gray-200 shadow-xs">
                  <span className="text-[11px] sm:text-xs font-bold text-gray-500">Today&apos;s Settled Bills</span>
                  <div className="text-xl sm:text-2xl font-black font-mono text-gray-900 mt-0.5">{settledOrders.length}</div>
                  <div className="text-[10px] text-gray-400 mt-0.5">Completed Sessions</div>
                </div>
                <div className="bg-white p-3 sm:p-4 rounded-2xl border border-gray-200 shadow-xs">
                  <span className="text-[11px] sm:text-xs font-bold text-gray-500">Total Sales (Gross)</span>
                  <div className="text-xl sm:text-2xl font-black font-mono text-emerald-700 mt-0.5">
                    ₹{registerMetrics.totalGrandSales}
                  </div>
                  <div className="text-[10px] text-emerald-800 font-semibold mt-0.5">
                    Net Food: ₹{registerMetrics.totalNetSales}
                  </div>
                </div>
                <div className="bg-white p-3 sm:p-4 rounded-2xl border border-gray-200 shadow-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] sm:text-xs font-bold text-gray-500">Taxes & Charges</span>
                    <span className="text-[9px] bg-amber-100 text-amber-800 font-bold px-1.5 py-0.2 rounded">Tax + SC</span>
                  </div>
                  <div className="text-xl sm:text-2xl font-black font-mono text-amber-700 mt-0.5">
                    ₹{registerMetrics.totalTaxAndCharges}
                  </div>
                  <div className="text-[10px] text-gray-500 font-medium mt-0.5">
                    GST (5%): ₹{registerMetrics.totalGst} • SC (5%): ₹{registerMetrics.totalServiceCharge}
                  </div>
                </div>
                <div className="bg-white p-3 sm:p-4 rounded-2xl border border-gray-200 shadow-xs">
                  <span className="text-[11px] sm:text-xs font-bold text-gray-500">Cash Collections</span>
                  <div className="text-xl sm:text-2xl font-black font-mono text-blue-700 mt-0.5">
                    ₹{registerMetrics.cashSales}
                  </div>
                  <div className="text-[10px] text-gray-400 mt-0.5">Cash Drawer</div>
                </div>
                <div className="bg-white p-3 sm:p-4 rounded-2xl border border-gray-200 shadow-xs col-span-2 sm:col-span-1">
                  <span className="text-[11px] sm:text-xs font-bold text-gray-500">UPI Collections</span>
                  <div className="text-xl sm:text-2xl font-black font-mono text-purple-700 mt-0.5">
                    ₹{registerMetrics.upiSales}
                  </div>
                  <div className="text-[10px] text-gray-400 mt-0.5">QR & Online Bank</div>
                </div>
              </div>

              {/* Settled Orders Table */}
              <div className="bg-white rounded-2xl border border-gray-200 shadow-xs overflow-hidden">
                <div className="p-3.5 border-b border-gray-200 flex justify-between items-center">
                  <div>
                    <h3 className="font-bold text-xs sm:text-sm text-gray-900">Today&apos;s Completed Invoices</h3>
                    <p className="text-[11px] text-gray-500 mt-0.5">Official GST billing register with exact collected amounts</p>
                  </div>
                  <span className="text-[11px] text-gray-500 font-mono">{new Date().toLocaleDateString()}</span>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs min-w-[550px]">
                    <thead className="bg-gray-50 border-b text-gray-500 font-bold uppercase text-[10px]">
                      <tr>
                        <th className="p-2.5">Serial No.</th>
                        <th className="p-2.5">Invoice #</th>
                        <th className="p-2.5">Table / Source</th>
                        <th className="p-2.5">Time</th>
                        <th className="p-2.5">Amount (Gross)</th>
                        <th className="p-2.5">Tax & Charges</th>
                        <th className="p-2.5">Mode</th>
                        <th className="p-2.5 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {settledOrders.map((ord: any, idx: number) => {
                        const fin = getSettledOrderFinancials(ord);
                        const timeStr = new Date(fin.settledTime).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true });

                        return (
                          <tr key={ord.id} className="hover:bg-gray-50 transition">
                            <td className="p-2.5 font-mono font-black text-gray-900">
                              #{idx + 1}
                            </td>
                            <td className="p-2.5 font-mono font-bold text-gray-900">
                              #{ord.order_number || ord.id}
                              {ord.isDuePaymentEvent && (
                                <div className="mt-0.5">
                                  <span className={`inline-block px-1.5 py-0.5 rounded font-sans font-bold text-[9px] uppercase ${
                                    ord.dueEventType === 'cleared'
                                      ? 'bg-emerald-100 text-emerald-800'
                                      : 'bg-amber-100 text-amber-800'
                                  }`}>
                                    {ord.dueEventType === 'cleared' ? 'Due Payment Cleared' : 'Due Advance'}
                                  </span>
                                </div>
                              )}
                            </td>
                            <td className="p-2.5 font-medium text-gray-800">
                              {String(ord.table_number || '').match(/^(Swiggy|Zomato|Takeaway)/i) ? ord.table_number : formatPosTableLabel(ord.table_number, getSectionNameForTable(ord.table_number, sections))}
                              {ord.isDuePaymentEvent && ord.dueCustomerName && (
                                <div className="text-[10px] text-gray-500 font-semibold">{ord.dueCustomerName}</div>
                              )}
                            </td>
                            <td className="p-2.5 text-gray-500 font-mono">{timeStr}</td>
                            <td className="p-2.5">
                              <span className="font-mono font-black text-gray-900 text-sm">₹{fin.grandTotal}</span>
                              <div className="text-[10px] text-gray-500">
                                {ord.isDuePaymentEvent
                                  ? (ord.dueEventType === 'cleared'
                                      ? `Bill Total: ₹${ord.dueBillTotal}`
                                      : `Bill: ₹${ord.dueBillTotal} • Due: ₹${ord.dueBalanceRemaining}`)
                                  : `Net Food: ₹${fin.netSubtotal}`}
                              </div>
                            </td>
                            <td className="p-2.5">
                              {ord.isDuePaymentEvent ? (
                                <>
                                  <span className="font-mono font-bold text-gray-400">—</span>
                                  <div className="text-[9px] text-gray-400">
                                    {ord.dueEventType === 'cleared' ? 'Due Settlement' : 'Partial Due Paid'}
                                  </div>
                                </>
                              ) : (
                                <>
                                  <span className="font-mono font-bold text-amber-700">₹{fin.gst + fin.serviceCharge}</span>
                                  <div className="text-[9px] text-gray-400">
                                    GST: ₹{fin.gst} {fin.serviceCharge > 0 ? `• SC: ₹${fin.serviceCharge}` : ''}
                                  </div>
                                </>
                              )}
                            </td>
                            <td className="p-2.5">
                              <span className={`px-2 py-0.5 rounded font-bold text-[10px] ${
                                fin.payMode === "UPI" ? "bg-purple-100 text-purple-700" : "bg-emerald-100 text-emerald-700"
                              }`}>
                                {fin.payMode}
                              </span>
                            </td>
                            <td className="p-2.5 text-right space-x-1.5 whitespace-nowrap">
                              <button
                                onClick={() => openEditSettledBillModal(ord)}
                                className="px-2 py-1 bg-amber-100 hover:bg-amber-200 text-amber-900 font-bold rounded-lg text-[10px] inline-flex items-center gap-1 shadow-2xs"
                              >
                                <Pencil size={12} /> Edit
                              </button>
                              <button
                                onClick={() => {
                                  if (ord.isDuePaymentEvent) {
                                    printOfficialInvoice(
                                      ord.table_number,
                                      ord.allOrders || [ord],
                                      ord.dueSubtotal || ord.dueBillTotal,
                                      ord.dueDiscount || 0,
                                      ord.dueGst || 0,
                                      ord.dueServiceCharge || 0,
                                      ord.dueBillTotal,
                                      fin.payMode
                                    );
                                  } else {
                                    printOfficialInvoice(
                                      ord.table_number, 
                                      ord.allOrders || [ord], 
                                      fin.subtotal, 
                                      fin.discount, 
                                      fin.gst, 
                                      fin.serviceCharge, 
                                      fin.grandTotal, 
                                      fin.payMode,
                                      fin.payMode === 'SPLIT' && fin.splitCash !== undefined
                                        ? { cash: Number(fin.splitCash), upi: Number(fin.splitUpi ?? Math.max(0, fin.grandTotal - Number(fin.splitCash))) }
                                        : undefined
                                    );
                                  }
                                }}
                                className="px-2 py-1 bg-gray-100 hover:bg-gray-200 text-gray-800 font-bold rounded-lg text-[10px] inline-flex items-center gap-1 shadow-2xs"
                              >
                                <Printer size={12} /> Reprint
                              </button>
                              <button
                                onClick={async () => {
                                  try {
                                    const res = await fetch("/api/orders/update", {
                                      method: "POST",
                                      headers: { "Content-Type": "application/json" },
                                      body: JSON.stringify({ orderIds: ord.orderIds || [ord.id], status: "archived" }),
                                    });
                                    const j = await res.json();
                                    if (!res.ok || !j.success) {
                                      toast.error(j.message || "Failed to delete bill");
                                      return;
                                    }
                                    setSettledOrders(prev => prev.filter(o => o.id !== ord.id));
                                    fetchSettledOrders();
                                    toast.success("Bill deleted from register & totals");
                                  } catch {
                                    toast.error("Failed to delete bill");
                                  }
                                }}
                                className="px-2 py-1 bg-red-100 hover:bg-red-200 text-red-700 font-bold rounded-lg text-[10px] inline-flex items-center gap-1 shadow-2xs"
                              >
                                Delete
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                      {settledOrders.length === 0 && (
                        <tr>
                          <td colSpan={8} className="p-8 text-center text-gray-400">
                            No settled bills recorded for today yet.
                          </td>
                        </tr>
                      )}
                    </tbody>
                    {settledOrders.length > 0 && (
                      <tfoot className="bg-gray-50 border-t-2 border-gray-200 font-black text-xs text-gray-900">
                        <tr>
                          <td colSpan={4} className="p-3 text-right uppercase tracking-wider text-gray-600">
                            Total ({registerMetrics.totalBills} Bills)
                          </td>
                          <td className="p-3 font-mono text-emerald-700">₹{registerMetrics.totalGrandSales}</td>
                          <td className="p-3 font-mono text-amber-700">₹{registerMetrics.totalTaxAndCharges}</td>
                          <td colSpan={2} className="p-3"></td>
                        </tr>
                      </tfoot>
                    )}
                  </table>
                </div>
              </div>
            </div>
          );
        })()}
      </div>

      {/* ============================================================= */}
      {/* MODAL 1: SHIFT / TRANSFER TABLE                                */}
      {/* ============================================================= */}
      {/* MODAL: EDIT SETTLED BILL FROM REGISTER                        */}
      {/* ============================================================= */}
      {editBillModal.isOpen && editBillModal.ord && (() => {
        const oldFin = getSettledOrderFinancials(editBillModal.ord);
        const newSubtotal = Math.round(editBillModal.items.reduce((s, it) => s + Number(it.price || 0) * Number(it.qty || 0), 0));
        const newAc = editBillModal.acCharge ? acAmount(newSubtotal, billing) : 0;
        const newGst = Math.round((newSubtotal + newAc) * 0.05);
        const newSc = editBillModal.serviceCharge ? Math.round(newSubtotal * 0.05) : 0;
        const baseGrand = newSubtotal + newAc + newGst + newSc;
        const cleanDisc = Math.min(baseGrand, Math.max(0, Math.round(Number(editBillModal.discount) || 0)));
        const newGrand = Math.max(0, baseGrand - cleanDisc);
        const net = Math.max(0, newSubtotal - cleanDisc);
        const diff = newGrand - oldFin.grandTotal;
        const q = editBillModal.search.trim().toLowerCase();
        const menuMatches = q
          ? menuItems.filter((m: any) =>
              String(m.name || '').toLowerCase().includes(q) ||
              String(m.short_code || '').toLowerCase().includes(q) ||
              String(m.short_code_2 || '').toLowerCase().includes(q)
            ).slice(0, 12)
          : menuItems.slice(0, 8);

        const addEditItem = (menuItem: any) => {
          setEditBillModal(prev => {
            const idx = prev.items.findIndex(
              it => it.name.toLowerCase() === String(menuItem.name).toLowerCase() && Number(it.price) === Number(menuItem.price)
            );
            const nextItems = [...prev.items];
            if (idx >= 0) {
              nextItems[idx] = { ...nextItems[idx], qty: Math.round((nextItems[idx].qty + 1) * 100) / 100 };
            } else {
              nextItems.push({
                id: String(menuItem.id),
                name: String(menuItem.name),
                price: Number(menuItem.price),
                qty: 1,
                ignore_discount: menuItem.ignore_discount === true,
              });
            }
            return { ...prev, items: nextItems };
          });
        };

        const changeEditQty = (index: number, delta: number) => {
          setEditBillModal(prev => {
            const nextItems = [...prev.items];
            const cur = nextItems[index];
            if (!cur) return prev;
            const nextQty = Math.round((cur.qty + delta) * 100) / 100;
            if (nextQty <= 0) {
              nextItems.splice(index, 1);
            } else {
              nextItems[index] = { ...cur, qty: nextQty };
            }
            return { ...prev, items: nextItems };
          });
        };

        return (
          <div className="fixed inset-0 bg-black/65 z-50 flex items-center justify-center p-3 sm:p-4 backdrop-blur-xs">
            <div className="bg-white rounded-3xl w-full max-w-3xl max-h-[92vh] flex flex-col overflow-hidden shadow-2xl">
              {/* Header */}
              <div className="px-5 py-4 bg-[#1E1B16] text-white flex items-center justify-between">
                <div>
                  <h3 className="font-black text-base sm:text-lg flex items-center gap-2">
                    <Pencil size={18} className="text-amber-400" />
                    Edit Settled Bill #{editBillModal.ord.order_number || editBillModal.ord.id}
                  </h3>
                  <p className="text-xs text-gray-300 mt-0.5">
                    {String(editBillModal.ord.table_number || '').match(/^(Swiggy|Zomato|Takeaway)/i)
                      ? editBillModal.ord.table_number
                      : `Table ${editBillModal.ord.table_number}`} • Updates in place (no duplicate bill)
                  </p>
                </div>
                <button
                  onClick={() => setEditBillModal(prev => ({ ...prev, isOpen: false, ord: null }))}
                  className="p-2 rounded-full bg-white/10 hover:bg-white/20 text-white"
                >
                  <X size={18} />
                </button>
              </div>

              {/* Body */}
              <div className="flex-1 overflow-y-auto p-4 sm:p-5 grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* Left: Current Docket Items */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-black uppercase tracking-wider text-gray-600">Current Bill Docket ({editBillModal.items.length})</h4>
                    <span className="text-xs font-mono font-bold text-gray-500">Old Total: ₹{oldFin.grandTotal}</span>
                  </div>

                  <div className="border border-gray-200 rounded-2xl divide-y divide-gray-100 max-h-[260px] overflow-y-auto bg-gray-50/50">
                    {editBillModal.items.map((it, idx) => (
                      <div key={`${it.id}-${idx}`} className="p-2.5 flex items-center justify-between gap-2 bg-white">
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-bold text-gray-900 truncate">{it.name}</div>
                          <div className="text-[11px] text-gray-500 font-mono">₹{it.price} × {it.qty} = <span className="font-bold text-gray-800">₹{Math.round(it.price * it.qty)}</span></div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => changeEditQty(idx, -1)}
                            className="w-7 h-7 rounded-lg border border-gray-300 bg-gray-50 hover:bg-gray-100 flex items-center justify-center font-bold text-gray-800"
                          >
                            <Minus size={13} />
                          </button>
                          <span className="w-7 text-center font-mono text-xs font-black">{it.qty}</span>
                          <button
                            type="button"
                            onClick={() => changeEditQty(idx, 1)}
                            className="w-7 h-7 rounded-lg border border-gray-300 bg-gray-50 hover:bg-gray-100 flex items-center justify-center font-bold text-gray-800"
                          >
                            <Plus size={13} />
                          </button>
                        </div>
                      </div>
                    ))}
                    {editBillModal.items.length === 0 && (
                      <div className="p-6 text-center text-xs text-gray-400">No items in docket. Add items from the right.</div>
                    )}
                  </div>

                  {/* Add Item From Menu */}
                  <div className="space-y-2 pt-1">
                    <label className="text-xs font-black uppercase tracking-wider text-gray-600 block">Add Item from Menu</label>
                    <div className="relative">
                      <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                      <input
                        type="text"
                        value={editBillModal.search}
                        onChange={e => setEditBillModal(prev => ({ ...prev, search: e.target.value }))}
                        placeholder="Search dish or short code..."
                        className="w-full pl-9 pr-3 py-2 text-xs rounded-xl border border-gray-300 focus:outline-none focus:border-amber-500"
                      />
                    </div>
                    <div className="border border-gray-200 rounded-xl max-h-[160px] overflow-y-auto divide-y divide-gray-100">
                      {menuMatches.map((m: any) => (
                        <button
                          key={m._cartKey || m.id}
                          type="button"
                          onClick={() => addEditItem(m)}
                          className="w-full px-3 py-2 text-left hover:bg-amber-50 flex items-center justify-between gap-2 text-xs transition"
                        >
                          <span className="font-semibold text-gray-900 truncate">{m.name}</span>
                          <span className="font-mono font-bold text-emerald-700 shrink-0">+ ₹{m.price}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Right: Taxes, Payment & Live Updated Summary */}
                <div className="space-y-3 flex flex-col justify-between">
                  <div className="space-y-3">
                    <h4 className="text-xs font-black uppercase tracking-wider text-gray-600">Updated Bill & Payment</h4>

                    {/* Payment Mode */}
                    <div className="bg-gray-50 p-3 rounded-2xl border border-gray-200 space-y-2.5">
                      <div className="text-xs font-bold text-gray-700">Payment Mode</div>
                      <div className="grid grid-cols-3 gap-1.5">
                        {(['CASH', 'UPI', 'SPLIT'] as const).map(mode => (
                          <button
                            key={mode}
                            type="button"
                            onClick={() => {
                              setEditBillModal(prev => ({
                                ...prev,
                                paymentMethod: mode,
                                splitCash: mode === 'SPLIT'
                                  ? (oldFin.payMode === 'CASH' ? oldFin.grandTotal : oldFin.payMode === 'SPLIT' ? Number(oldFin.splitCash || 0) : Math.max(0, diff))
                                  : prev.splitCash,
                              }));
                            }}
                            className={`py-2 rounded-xl text-xs font-black border transition ${
                              editBillModal.paymentMethod === mode
                                ? 'bg-[#1E1B16] text-white border-[#1E1B16]'
                                : 'bg-white text-gray-700 border-gray-200 hover:bg-gray-100'
                            }`}
                          >
                            {mode}
                          </button>
                        ))}
                      </div>

                      {editBillModal.paymentMethod === 'SPLIT' && (
                        <div className="grid grid-cols-2 gap-2 pt-1">
                          <div>
                            <label className="text-[10px] font-bold text-gray-500 uppercase">Cash Part (₹)</label>
                            <input
                              type="number"
                              min={0}
                              max={newGrand}
                              value={editBillModal.splitCash}
                              onChange={e => setEditBillModal(prev => ({ ...prev, splitCash: Math.max(0, Math.min(newGrand, Number(e.target.value) || 0)) }))}
                              className="mt-0.5 w-full px-2.5 py-1.5 rounded-lg border border-gray-300 font-mono text-xs font-bold bg-white"
                            />
                          </div>
                          <div>
                            <label className="text-[10px] font-bold text-gray-500 uppercase">UPI Part (₹)</label>
                            <div className="mt-0.5 w-full px-2.5 py-1.5 rounded-lg border border-gray-200 font-mono text-xs font-bold bg-gray-100 text-gray-800">
                              ₹{Math.max(0, newGrand - Math.min(newGrand, editBillModal.splitCash))}
                            </div>
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Discount & Toggles */}
                    <div className="bg-gray-50 p-3 rounded-2xl border border-gray-200 space-y-2">
                      {editBillModal.ord.isDuePaymentEvent && (
                        <div className="flex items-center justify-between gap-2 pb-2 border-b border-gray-200">
                          <label className="text-xs font-bold text-amber-800">Due Paid Amount (₹)</label>
                          <input
                            type="number"
                            min={0}
                            value={editBillModal.duePaidAmount ?? 0}
                            onChange={e => setEditBillModal(prev => ({ ...prev, duePaidAmount: Math.max(0, Number(e.target.value) || 0) }))}
                            className="w-28 px-2.5 py-1.5 rounded-lg border border-amber-300 font-mono text-xs font-bold text-right bg-white"
                          />
                        </div>
                      )}
                      <div className="flex items-center justify-between gap-2">
                        <label className="text-xs font-bold text-gray-700">Flat Discount (₹)</label>
                        <input
                          type="number"
                          min={0}
                          value={editBillModal.discount}
                          onChange={e => setEditBillModal(prev => ({ ...prev, discount: Math.max(0, Number(e.target.value) || 0) }))}
                          className="w-28 px-2.5 py-1.5 rounded-lg border border-gray-300 font-mono text-xs font-bold text-right bg-white"
                        />
                      </div>
                      <div className="flex items-center gap-3 text-xs pt-1">
                        {billing.acEnabled && (
                          <label className="flex items-center gap-1.5 cursor-pointer font-semibold text-gray-700">
                            <input
                              type="checkbox"
                              checked={editBillModal.acCharge}
                              onChange={e => setEditBillModal(prev => ({ ...prev, acCharge: e.target.checked }))}
                            />
                            {billing.acLabel}
                          </label>
                        )}
                        <label className="flex items-center gap-1.5 cursor-pointer font-semibold text-gray-700">
                          <input
                            type="checkbox"
                            checked={editBillModal.serviceCharge}
                            onChange={e => setEditBillModal(prev => ({ ...prev, serviceCharge: e.target.checked }))}
                          />
                          Service Charge (5%)
                        </label>
                      </div>
                    </div>

                    {/* Summary Box */}
                    <div className="bg-amber-50/70 border border-amber-200 rounded-2xl p-3.5 space-y-1.5 text-xs">
                      <div className="flex justify-between"><span>Food Subtotal</span><span className="font-mono font-bold">₹{newSubtotal}</span></div>
                      {cleanDisc > 0 && <div className="flex justify-between text-emerald-700"><span>Discount</span><span className="font-mono font-bold">-₹{cleanDisc}</span></div>}
                      {newAc > 0 && <div className="flex justify-between"><span>{billing.acLabel}</span><span className="font-mono font-bold">₹{newAc}</span></div>}
                      <div className="flex justify-between"><span>GST (5% • 2.5% CGST + 2.5% SGST)</span><span className="font-mono font-bold">₹{newGst}</span></div>
                      {newSc > 0 && <div className="flex justify-between"><span>Service Charge (5%)</span><span className="font-mono font-bold">₹{newSc}</span></div>}
                      <div className="border-t border-amber-200 pt-2 mt-1 flex justify-between items-baseline text-sm font-black text-gray-900">
                        <span>New Grand Total</span>
                        <span className="font-mono text-base text-emerald-800">₹{newGrand}</span>
                      </div>
                      <div className="flex justify-between text-[11px] font-bold text-amber-900">
                        <span>Difference vs Old Bill (₹{oldFin.grandTotal})</span>
                        <span className="font-mono">{diff >= 0 ? `+₹${diff}` : `-₹${Math.abs(diff)}`}</span>
                      </div>
                    </div>
                  </div>

                  {/* Actions */}
                  <div className="grid grid-cols-2 gap-2 pt-2">
                    <button
                      type="button"
                      disabled={editBillModal.saving || editBillModal.items.length === 0}
                      onClick={() => handleSaveEditedSettledBill(false)}
                      className="py-3 px-3 rounded-xl bg-gray-900 hover:bg-black text-white font-bold text-xs disabled:opacity-50"
                    >
                      {editBillModal.saving ? 'Saving…' : 'Save & Update Bill'}
                    </button>
                    <button
                      type="button"
                      disabled={editBillModal.saving || editBillModal.items.length === 0}
                      onClick={() => handleSaveEditedSettledBill(true)}
                      className="py-3 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center justify-center gap-1.5 disabled:opacity-50"
                    >
                      <Printer size={14} />
                      {editBillModal.saving ? 'Saving…' : 'Save & Reprint'}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ============================================================= */}
      {/* MODAL 1: SHIFT / TRANSFER TABLE                                */}
      {/* ============================================================= */}
      {isShiftModalOpen && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4 backdrop-blur-xs">
          <div className="bg-white rounded-3xl w-full max-w-sm p-5 space-y-4 shadow-2xl">
            <h3 className="font-black text-base sm:text-lg text-gray-900 flex items-center gap-2">
              <RotateCcw className="text-blue-600" size={18} /> Shift {selectedTable ? formatPosTableLabel(selectedTable, getSectionNameForTable(selectedTable, sections)) : ''}
            </h3>
            <p className="text-xs text-gray-500">
              Transfer active running KOTs to an empty table.
            </p>

            <div>
              <label className="block text-xs font-bold text-gray-700 mb-1">Target Empty Table:</label>
              <select
                value={targetShiftTable}
                onChange={e => setTargetShiftTable(e.target.value)}
                className="w-full border border-gray-200 rounded-xl p-2.5 text-xs sm:text-sm font-bold focus:ring-2 focus:ring-blue-500 outline-none"
              >
                <option value="">-- Choose Free Table --</option>
                {tablesList.filter(t => t.status === "FREE").map(t => (
                  <option key={t.tableNumber} value={t.tableNumber}>
                    Table {t.tableNumber} (🟢 Free - {t.sectionName})
                  </option>
                ))}
              </select>
            </div>

            <div className="flex gap-2 pt-2">
              <button
                onClick={() => setIsShiftModalOpen(false)}
                className="flex-1 py-2.5 bg-gray-100 hover:bg-gray-200 text-gray-700 font-bold rounded-xl text-xs"
              >
                Cancel
              </button>
              <button
                onClick={handleShiftTable}
                className="flex-1 py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-xl text-xs shadow-md"
              >
                Confirm Shift
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ============================================================= */}
      {/* MODAL 2: PETPOOJA SETTLEMENT, TENDER & DIGITAL BILL            */}
      {/* ============================================================= */}
      {dueModal.isOpen && dueModal.data && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-3 sm:p-4 backdrop-blur-xs">
          <div className="bg-white rounded-3xl w-full max-w-sm overflow-hidden shadow-2xl">
            <div className="p-4 bg-amber-600 text-white">
              <h3 className="font-black text-lg">Record Customer Due</h3>
              <p className="text-xs text-white/90">Table {dueModal.data.tableNumber} • ₹{dueModal.data.grandTotal}</p>
            </div>
            <div className="p-4 space-y-3">
              <div>
                <label className="block text-xs font-bold text-gray-700 mb-1">Customer Name</label>
                <input
                  value={dueName}
                  onChange={e => setDueName(e.target.value)}
                  placeholder="Customer name"
                  className="w-full border border-gray-300 rounded-xl p-2.5 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-gray-700 mb-1">Phone Number</label>
                <input
                  value={duePhone}
                  onChange={e => setDuePhone(e.target.value)}
                  inputMode="tel"
                  placeholder="10-digit mobile number"
                  className="w-full border border-gray-300 rounded-xl p-2.5 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-gray-700 mb-1">Amount Received Now (₹)</label>
                <input type="number" min="0" max={Math.max(0, dueModal.data.grandTotal - 1)} step="1"
                  value={duePaidAmount} onChange={e => setDuePaidAmount(e.target.value)} inputMode="numeric"
                  className="w-full border border-gray-300 rounded-xl p-2.5 text-sm" />
                <p className="mt-1 text-xs font-bold text-amber-700">Balance due: ₹{Math.max(0, dueModal.data.grandTotal - (Number(duePaidAmount) || 0))}</p>
              </div>
              <div>
                <label className="block text-xs font-bold text-gray-700 mb-1">Received By</label>
                <select value={dueModal.data.paymentMethod}
                  onChange={e => setDueModal(prev => ({ ...prev, data: { ...prev.data, paymentMethod: e.target.value } }))}
                  className="w-full border border-gray-300 rounded-xl p-2.5 text-sm bg-white">
                  <option value="CASH">Cash</option><option value="UPI">UPI</option>
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  onClick={() => {
                    setDueModal({ isOpen: false, data: null });
                    setDueName("");
                    setDuePhone("");
                  }}
                  className="py-2.5 rounded-xl border border-gray-300 text-gray-700 font-bold text-sm"
                >
                  Cancel
                </button>
                <button
                  onClick={recordDue}
                  className="py-2.5 rounded-xl bg-amber-600 text-white font-bold text-sm"
                >
                  Record Due
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {waModal.isOpen && waModal.data && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-3 sm:p-4 backdrop-blur-xs">
          <div className="bg-white rounded-3xl w-full max-w-sm sm:max-w-md overflow-hidden shadow-2xl animate-in zoom-in-95 duration-150 max-h-[92vh] flex flex-col">
            {/* Header */}
            <div className={`p-3.5 text-white text-center ${
              waModal.paymentMethod === 'CASH' ? 'bg-emerald-600' :
              waModal.paymentMethod === 'UPI' ? 'bg-purple-600' : 'bg-blue-600'
            }`}>
              <h3 className="font-black text-base sm:text-lg">
                Settle Table {waModal.data.tableNumber} • ₹{waModal.data.grandTotal}
              </h3>
              <p className="text-white/90 text-xs font-bold">
                {waModal.paymentMethod === 'CASH' ? '💵 CASH SETTLEMENT' : waModal.paymentMethod === 'UPI' ? '📱 DYNAMIC UPI QR' : '🔀 SPLIT PAYMENT (CASH + UPI)'}
              </p>
            </div>

            <div className="p-4 sm:p-5 space-y-3.5 overflow-y-auto flex-1">
              {/* Payment Method Selector */}
              <div className="grid grid-cols-4 gap-1.5">
                {(['CASH', 'UPI', 'SPLIT', 'DUE'] as const).map(mode => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => {
                      setWaModal(prev => ({ ...prev, paymentMethod: mode }));
                      if (mode === 'CASH') setCashTendered(waModal.data?.grandTotal || 0);
                      else if (mode === 'SPLIT') setSplitCashAmt(Math.round((waModal.data?.grandTotal || 0) / 2));
                    }}
                    className={`py-2 px-1 rounded-xl font-black text-xs transition border-2 ${
                      waModal.paymentMethod === mode
                        ? "bg-gray-900 text-white border-gray-900 shadow-xs"
                        : "bg-gray-50 text-gray-700 border-gray-200 hover:bg-gray-100"
                    }`}
                  >
                    {mode}
                  </button>
                ))}
              </div>

              {/* CASH TENDER CALCULATOR */}
              {waModal.paymentMethod === 'CASH' && (
                <div className="bg-emerald-50 border border-emerald-200 p-3 rounded-2xl space-y-2">
                  <div className="flex items-center justify-between text-xs font-bold text-emerald-950">
                    <span>Cash Tendered / Received:</span>
                    <span className="font-mono text-sm text-emerald-900">Bill: ₹{waModal.data.grandTotal}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-gray-500 text-sm">₹</span>
                    <input
                      type="number"
                      value={cashTendered || ''}
                      onChange={(e) => setCashTendered(Number(e.target.value) || 0)}
                      className="w-full bg-white border border-emerald-300 rounded-xl p-2 font-mono font-black text-base text-gray-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                      placeholder={String(waModal.data.grandTotal)}
                    />
                  </div>

                  {/* Quick Denominations */}
                  <div className="flex items-center gap-1.5 flex-wrap text-xs">
                    <button
                      type="button"
                      onClick={() => setCashTendered(waModal.data.grandTotal)}
                      className="px-2.5 py-1 bg-white hover:bg-emerald-100 border border-emerald-300 rounded-lg font-bold text-emerald-800 text-[11px]"
                    >
                      Exact (₹{waModal.data.grandTotal})
                    </button>
                    {[500, 1000, 2000].map(amt => (
                      <button
                        key={amt}
                        type="button"
                        onClick={() => setCashTendered(amt)}
                        className="px-2.5 py-1 bg-white hover:bg-emerald-100 border border-emerald-300 rounded-lg font-bold text-emerald-800 text-[11px]"
                      >
                        ₹{amt}
                      </button>
                    ))}
                  </div>

                  {/* Return Change Indicator */}
                  <div className="pt-1.5 border-t border-emerald-200 flex items-center justify-between font-mono font-black">
                    <span className="text-xs text-gray-700">Change to Return:</span>
                    <span className={`text-base ${cashTendered >= waModal.data.grandTotal ? 'text-emerald-700' : 'text-red-600'}`}>
                      {cashTendered >= waModal.data.grandTotal 
                        ? `₹${cashTendered - waModal.data.grandTotal}` 
                        : `Short by ₹${waModal.data.grandTotal - cashTendered}`}
                    </span>
                  </div>
                </div>
              )}

              {/* DYNAMIC UPI QR DISPLAY */}
              {waModal.paymentMethod === 'UPI' && (
                <div className="bg-purple-50 border border-purple-200 p-3 rounded-2xl flex flex-col items-center text-center">
                  <span className="text-xs font-bold text-purple-900 mb-1">Customer Counter Scan QR</span>
                  <img
                    src={payQrImage(pay, waModal.data.grandTotal, `Table ${waModal.data.tableNumber}`, 150)}
                    alt="UPI QR Code"
                    className="w-36 h-36 my-1 border p-1 rounded-xl shadow-xs bg-white"
                  />
                  <div className="font-mono font-black text-sm text-purple-950">₹{waModal.data.grandTotal}</div>
                  <div className="text-[10px] text-gray-500">Google Pay • PhonePe • Paytm • BHIM</div>
                </div>
              )}

              {/* SPLIT PAYMENT (CASH + UPI) */}
              {waModal.paymentMethod === 'SPLIT' && (
                <div className="bg-blue-50 border border-blue-200 p-3 rounded-2xl space-y-2.5 text-xs">
                  <div className="flex items-center justify-between font-bold text-blue-950">
                    <span>Split Payment:</span>
                    <span className="font-mono">Total: ₹{waModal.data.grandTotal}</span>
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-gray-700 mb-1">Cash Part (₹):</label>
                    <input
                      type="number"
                      value={splitCashAmt || ''}
                      onChange={(e) => setSplitCashAmt(Math.min(waModal.data.grandTotal, Math.max(0, Number(e.target.value) || 0)))}
                      className="w-full bg-white border border-blue-300 rounded-xl p-2 font-mono font-bold text-sm text-gray-900 focus:outline-none"
                    />
                  </div>

                  <div className="p-2 bg-white rounded-xl border border-blue-200 flex items-center justify-between font-mono font-bold">
                    <span className="text-gray-600">UPI Part:</span>
                    <span className="text-purple-700">₹{Math.max(0, waModal.data.grandTotal - splitCashAmt)}</span>
                  </div>
                </div>
              )}

              {/* Discount Amount (₹) */}
              <div>
                <label className="block text-xs font-bold text-gray-700 mb-1">Discount (₹):</label>
                <input
                  type="number"
                  min="0"
                  placeholder="0"
                  value={waModal.data.discount || ""}
                  onChange={(e) => {
                    const sub = waModal.data.subtotal || 0;
                    const ac = billing.acEnabled ? acAmount(sub, billing) : 0;
                    const g = Math.round((sub + ac) * 0.05);
                    const baseGrand = sub + ac + g;
                    const disc = Math.min(baseGrand, Math.max(0, Number(e.target.value) || 0));
                    const newGrand = Math.max(0, baseGrand - disc);
                    setWaModal(prev => ({
                      ...prev,
                      data: {
                        ...prev.data,
                        discount: disc,
                        gst: g,
                        grandTotal: newGrand
                      }
                    }));
                    if (waModal.paymentMethod === 'CASH') setCashTendered(newGrand);
                    else if (waModal.paymentMethod === 'SPLIT') setSplitCashAmt(Math.round(newGrand / 2));
                  }}
                  className="w-full border-2 border-gray-200 rounded-xl p-2.5 font-mono font-bold text-gray-800 focus:border-gray-900 outline-none text-xs"
                />
              </div>

              {/* Action Buttons */}
              <div className="space-y-2 pt-1">
                <button
                  onClick={() => {
                    const payMode = waModal.paymentMethod || 'CASH';
                    const splitObj = payMode === 'SPLIT' ? { cash: splitCashAmt, upi: Math.max(0, waModal.data.grandTotal - splitCashAmt) } : undefined;
                    if (waPhone.replace(/\D/g, '').length >= 10) {
                      handleSendWa();
                    } else {
                      markPaid(
                        waModal.data.tableNumber, 
                        waModal.data.groupOrders.map((o: any) => o.id), 
                        payMode,
                        undefined,
                        {
                          subtotal: waModal.data.subtotal,
                          discount: waModal.data.discount,
                          discountFromGrand: true,
                          gst: waModal.data.gst,
                          serviceCharge: waModal.data.serviceCharge,
                          grandTotal: waModal.data.grandTotal
                        },
                        splitObj
                      );
                      setWaModal({ isOpen: false, data: null, paymentMethod: null });
                      setWaPhone('');
                    }
                  }}
                  className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-black py-2.5 rounded-xl transition shadow-md text-xs flex items-center justify-center gap-2"
                >
                  <CheckCircle2 size={15} /> Confirm Payment & Clear Table
                </button>

                <button
                  onClick={() => {
                    const { tableNumber, groupOrders, grandTotal, subtotal, discount, gst, serviceCharge } = waModal.data;
                    const finalSub = subtotal || groupOrders.reduce((a: any, o: any) => a + Number(o.total_amount || 0), 0);
                    const finalDisc = discount || 0;
                    const finalGst = gst || Math.round(finalSub * 0.05);
                    const finalSc = serviceCharge || 0;
                    const payMode = waModal.paymentMethod || 'CASH';
                    const splitObj = payMode === 'SPLIT' ? { cash: splitCashAmt, upi: Math.max(0, grandTotal - splitCashAmt) } : undefined;
                    printOfficialInvoice(tableNumber, groupOrders, finalSub, finalDisc, finalGst, finalSc, grandTotal, payMode, splitObj);
                    markPaid(
                      tableNumber, 
                      groupOrders.map((o: any) => o.id), 
                      payMode,
                      undefined,
                      { subtotal: finalSub, discount: finalDisc, discountFromGrand: true, gst: finalGst, serviceCharge: finalSc, grandTotal },
                      splitObj
                    );
                    setWaModal({ isOpen: false, data: null, paymentMethod: null });
                    setWaPhone('');
                  }}
                  className="w-full bg-gray-900 hover:bg-black text-white font-bold py-2.5 rounded-xl transition text-xs flex items-center justify-center gap-2"
                >
                  <Printer size={14} /> Print 80mm GST Invoice & Clear Table
                </button>

                <button
                  type="button"
                  onClick={() => {
                    const { tableNumber, groupOrders, grandTotal, subtotal, discount, gst, serviceCharge } = waModal.data;
                    const finalSub = subtotal || groupOrders.reduce((a: any, o: any) => a + Number(o.total_amount || 0), 0);
                    const finalDisc = discount || 0;
                    const finalGst = gst || Math.round(finalSub * 0.05);
                    const finalSc = serviceCharge || 0;
                    const payMode = waModal.paymentMethod || 'CASH';
                    const splitObj = payMode === 'SPLIT' ? { cash: splitCashAmt, upi: Math.max(0, grandTotal - splitCashAmt) } : undefined;
                    printOfficialInvoice(tableNumber, groupOrders, finalSub, finalDisc, finalGst, finalSc, grandTotal, payMode, splitObj);
                    toast.success("Printed updated slip to hand customer!", { icon: "🖨️" });
                  }}
                  className="w-full bg-white hover:bg-gray-100 text-gray-800 border border-gray-300 font-bold py-2 rounded-xl transition text-xs flex items-center justify-center gap-2 shadow-2xs"
                >
                  <Printer size={13} className="text-blue-600" />
                  <span>Reprint Slip for Customer (Keep Open)</span>
                </button>

                {waPhone.replace(/\D/g, '').length >= 10 && (
                  <button
                    onClick={handleSendWa}
                    className="w-full bg-[#25D366] hover:bg-[#1ebd5b] text-white font-bold py-2.5 rounded-xl transition text-xs flex items-center justify-center gap-2"
                  >
                    <Send size={14} /> Send WhatsApp Bill & Clear Table
                  </button>
                )}

                <button
                  onClick={() => { setWaModal({ isOpen: false, data: null, paymentMethod: null }); setWaPhone(''); }}
                  className="w-full text-gray-400 font-bold py-1 text-xs hover:text-gray-600 transition"
                >
                  Cancel (Keep Table)
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ------------------------------------------------------------- */}
      {/* MODAL: MANAGER / OWNER SECURITY PIN (PETPOOJA STANDARD)       */}
      {/* ------------------------------------------------------------- */}
      {isAdminPinModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-[#1E1B16] text-white border border-[#3a3328] rounded-3xl w-full max-w-sm p-6 shadow-2xl space-y-5 animate-in fade-in zoom-in-95 duration-150">
            <div className="text-center space-y-1">
              <div className="w-12 h-12 mx-auto rounded-2xl bg-gradient-to-br from-[#A18D6D] to-[#6F624E] flex items-center justify-center text-white shadow-md">
                <Lock size={22} />
              </div>
              <h3 className="font-playfair text-lg font-bold tracking-wide text-white pt-2">
                Manager / Owner Access
              </h3>
              <p className="text-xs text-gray-400">
                Enter 4-digit security PIN to unlock Admin Back-Office & Reports
              </p>
            </div>

            {/* PIN Display */}
            <div className="space-y-2">
              <div className="flex items-center justify-center gap-3">
                {[0, 1, 2, 3].map((idx) => {
                  const filled = adminPinInput.length > idx;
                  return (
                    <div
                      key={idx}
                      className={`w-11 h-12 rounded-xl border-2 flex items-center justify-center text-xl font-bold font-mono transition ${
                        filled 
                          ? 'border-[#A18D6D] bg-[#A18D6D]/20 text-[#e8d5b5]' 
                          : 'border-white/10 bg-white/5 text-transparent'
                      }`}
                    >
                      {filled ? '●' : '—'}
                    </div>
                  );
                })}
              </div>

              {adminPinError && (
                <p className="text-[11px] text-red-400 font-bold text-center animate-bounce">
                  {adminPinError}
                </p>
              )}
            </div>

            {/* Touch Screen Keypad (0-9, C, Backspace) */}
            <div className="grid grid-cols-3 gap-2">
              {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((num) => (
                <button
                  key={num}
                  type="button"
                  onClick={() => {
                    if (adminPinInput.length < 4) {
                      const next = adminPinInput + num;
                      setAdminPinInput(next);
                      setAdminPinError("");
                      if (next.length === 4) handleVerifyAdminPin(next);
                    }
                  }}
                  className="py-3 bg-white/10 hover:bg-white/20 active:scale-95 rounded-xl font-mono text-lg font-bold text-white transition"
                >
                  {num}
                </button>
              ))}
              <button
                type="button"
                onClick={() => { setAdminPinInput(""); setAdminPinError(""); }}
                className="py-3 bg-red-500/20 hover:bg-red-500/30 active:scale-95 text-red-300 rounded-xl text-xs font-black uppercase transition"
              >
                Clear
              </button>
              <button
                type="button"
                onClick={() => {
                  if (adminPinInput.length < 4) {
                    const next = adminPinInput + "0";
                    setAdminPinInput(next);
                    setAdminPinError("");
                    if (next.length === 4) handleVerifyAdminPin(next);
                  }
                }}
                className="py-3 bg-white/10 hover:bg-white/20 active:scale-95 rounded-xl font-mono text-lg font-bold text-white transition"
              >
                0
              </button>
              <button
                type="button"
                onClick={() => {
                  setAdminPinInput(prev => prev.slice(0, -1));
                  setAdminPinError("");
                }}
                className="py-3 bg-white/10 hover:bg-white/20 active:scale-95 text-gray-300 rounded-xl text-xs font-black transition flex items-center justify-center"
              >
                ⌫
              </button>
            </div>

            <div className="pt-1 space-y-2">
              <button
                type="button"
                onClick={() => {
                  setIsAdminPinModalOpen(false);
                  setAdminPinInput("");
                  setAdminPinError("");
                }}
                className="w-full py-2 text-xs font-bold text-gray-400 hover:text-white transition"
              >
                Cancel / Return to POS
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ------------------------------------------------------------- */}
      {/* MODAL: START TAKEAWAY / SWIGGY / ZOMATO ORDER                  */}
      {/* ------------------------------------------------------------- */}
      {isDeliveryChannelModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white text-gray-900 rounded-3xl w-full max-w-md p-5 sm:p-6 shadow-2xl space-y-5 animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between pb-3 border-b">
              <div>
                <h3 className="text-base font-black text-gray-900 flex items-center gap-2">
                  <Bike className="text-gray-900" size={18} /> New Delivery / Parcel Docket
                </h3>
                <p className="text-xs text-gray-500">Select order channel & punch items for Kitchen</p>
              </div>
              <button
                onClick={() => setIsDeliveryChannelModalOpen(false)}
                className="p-1.5 hover:bg-gray-100 rounded-xl text-gray-400 hover:text-gray-700 transition"
              >
                <X size={18} />
              </button>
            </div>

            {/* 3 Channel Options */}
            <div className="grid grid-cols-3 gap-2.5">
              {/* Takeaway */}
              <button
                type="button"
                onClick={() => setSelectedChannel('TAKEAWAY')}
                className={`p-3 rounded-2xl border-2 text-center transition flex flex-col items-center justify-center gap-1.5 ${
                  selectedChannel === 'TAKEAWAY'
                    ? 'border-amber-600 bg-amber-50 text-amber-950 shadow-sm'
                    : 'border-gray-200 hover:border-gray-300 text-gray-600 bg-gray-50/50'
                }`}
              >
                <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${selectedChannel === 'TAKEAWAY' ? 'bg-amber-600 text-white' : 'bg-gray-200 text-gray-600'}`}>
                  <ShoppingBag size={20} />
                </div>
                <div className="font-extrabold text-xs">Direct Parcel</div>
                <div className="text-[10px] text-gray-500">Takeaway</div>
              </button>

              {/* Swiggy */}
              <button
                type="button"
                onClick={() => setSelectedChannel('SWIGGY')}
                className={`p-3 rounded-2xl border-2 text-center transition flex flex-col items-center justify-center gap-1.5 ${
                  selectedChannel === 'SWIGGY'
                    ? 'border-[#FC8019] bg-orange-50 text-orange-950 shadow-sm'
                    : 'border-gray-200 hover:border-gray-300 text-gray-600 bg-gray-50/50'
                }`}
              >
                <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${selectedChannel === 'SWIGGY' ? 'bg-[#FC8019] text-white' : 'bg-gray-200 text-gray-600'}`}>
                  <Bike size={20} />
                </div>
                <div className="font-extrabold text-xs text-[#FC8019]">Swiggy</div>
                <div className="text-[10px] text-gray-500">Online Order</div>
              </button>

              {/* Zomato */}
              <button
                type="button"
                onClick={() => setSelectedChannel('ZOMATO')}
                className={`p-3 rounded-2xl border-2 text-center transition flex flex-col items-center justify-center gap-1.5 ${
                  selectedChannel === 'ZOMATO'
                    ? 'border-[#E23744] bg-red-50 text-red-950 shadow-sm'
                    : 'border-gray-200 hover:border-gray-300 text-gray-600 bg-gray-50/50'
                }`}
              >
                <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${selectedChannel === 'ZOMATO' ? 'bg-[#E23744] text-white' : 'bg-gray-200 text-gray-600'}`}>
                  <Utensils size={20} />
                </div>
                <div className="font-extrabold text-xs text-[#E23744]">Zomato</div>
                <div className="text-[10px] text-gray-500">Online Order</div>
              </button>
            </div>

            {/* Inputs */}
            <div className="space-y-3 pt-1">
              <div>
                <label className="block text-xs font-bold text-gray-700 mb-1">
                  {selectedChannel === 'SWIGGY' ? 'Swiggy Order ID / Token #' : selectedChannel === 'ZOMATO' ? 'Zomato Order ID / Token #' : 'Token / Customer Token #'}:
                </label>
                <input
                  type="text"
                  placeholder={selectedChannel === 'SWIGGY' ? 'e.g. 4821 (from Swiggy device)' : selectedChannel === 'ZOMATO' ? 'e.g. 9102 (from Zomato device)' : 'Optional Token # or Name'}
                  value={onlineOrderId}
                  onChange={(e) => setOnlineOrderId(e.target.value)}
                  className="w-full border-2 border-gray-200 focus:border-gray-900 rounded-xl p-2.5 text-xs font-bold font-mono outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-700 mb-1">
                  {selectedChannel === 'TAKEAWAY' ? 'Customer Name / Phone (Optional)' : 'Rider / Delivery Partner Name (Optional)'}:
                </label>
                <input
                  type="text"
                  placeholder="e.g. Rider Manoj / 9876543210"
                  value={deliveryRiderName}
                  onChange={(e) => setDeliveryRiderName(e.target.value)}
                  className="w-full border-2 border-gray-200 focus:border-gray-900 rounded-xl p-2.5 text-xs font-medium outline-none"
                />
              </div>
            </div>

            {/* Action Buttons */}
            <div className="space-y-2 pt-2">
              <button
                type="button"
                onClick={() => handleStartDeliveryOrder()}
                className={`w-full py-3 text-white font-black text-xs uppercase rounded-xl transition shadow-md flex items-center justify-center gap-2 ${
                  selectedChannel === 'SWIGGY'
                    ? 'bg-[#FC8019] hover:bg-[#e06f14]'
                    : selectedChannel === 'ZOMATO'
                    ? 'bg-[#E23744] hover:bg-[#c92b37]'
                    : 'bg-amber-600 hover:bg-amber-700'
                }`}
              >
                <Check size={16} />
                <span>Start Punching {selectedChannel === 'SWIGGY' ? 'Swiggy' : selectedChannel === 'ZOMATO' ? 'Zomato' : 'Takeaway'}</span>
              </button>

              <button
                type="button"
                onClick={() => setIsDeliveryChannelModalOpen(false)}
                className="w-full py-1 text-xs font-bold text-gray-400 hover:text-gray-600 transition"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
      <PrinterSettingsModal
        isOpen={isPrinterModalOpen}
        onClose={() => setIsPrinterModalOpen(false)}
      />
      </div>
      {/* MOVE TABLE MODAL */}
      {moveTableModal.isOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4" onClick={() => setMoveTableModal({ isOpen: false, from: "", to: "" })}>
          <div className="bg-white rounded-2xl shadow-xl max-w-2xl w-full p-5 space-y-4 max-h-[88vh] flex flex-col" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between border-b pb-2 shrink-0">
              <h3 className="font-black text-base text-gray-900">⇄ Move / Shift Table</h3>
              <button onClick={() => setMoveTableModal({ isOpen: false, from: "", to: "" })} className="p-1 rounded-lg hover:bg-gray-100 text-gray-500">
                <X size={16} />
              </button>
            </div>
            <div className="space-y-4 overflow-y-auto flex-1 pr-1">
              <div>
                <label className="block text-xs font-bold text-gray-700 mb-1.5">1. Select From Table (Running):</label>
                <div className="grid grid-cols-4 sm:grid-cols-6 gap-1.5">
                  {tablesList.filter(t => t.status !== "FREE").map(t => {
                    const selected = moveTableModal.from === t.tableNumber;
                    return (
                      <button
                        key={t.tableNumber}
                        type="button"
                        onClick={() => setMoveTableModal(prev => ({ ...prev, from: t.tableNumber }))}
                        className={`p-2 rounded-xl border-2 text-left transition ${
                          selected
                            ? "ring-2 ring-blue-600 border-blue-600 bg-yellow-300"
                            : t.status === "BILLING"
                            ? "bg-emerald-300 border-emerald-600"
                            : "bg-yellow-300 border-yellow-500"
                        }`}
                      >
                        <div className="font-black text-xs text-gray-900 font-mono">{formatPosTableLabel(t.tableNumber, t.sectionName)}</div>
                        <div className="text-[10px] font-bold text-gray-800">₹{calcTableGrandTotal(t.total)}</div>
                      </button>
                    );
                  })}
                  {tablesList.filter(t => t.status !== "FREE").length === 0 && (
                    <div className="col-span-full text-xs text-gray-400 py-2">No running tables right now.</div>
                  )}
                </div>
              </div>
              <div>
                <label className="block text-xs font-bold text-gray-700 mb-1.5">2. Select To Table (Destination):</label>
                <div className="grid grid-cols-4 sm:grid-cols-6 gap-1.5">
                  {tablesList.filter(t => t.tableNumber !== moveTableModal.from).map(t => {
                    const selected = moveTableModal.to === t.tableNumber;
                    return (
                      <button
                        key={t.tableNumber}
                        type="button"
                        onClick={() => setMoveTableModal(prev => ({ ...prev, to: t.tableNumber }))}
                        className={`p-2 rounded-xl border-2 text-left transition ${
                          selected
                            ? "ring-2 ring-blue-600 border-blue-600 bg-blue-50"
                            : t.status === "FREE"
                            ? "bg-white border-gray-200 hover:border-gray-400"
                            : "bg-yellow-200 border-yellow-400"
                        }`}
                      >
                        <div className="font-black text-xs text-gray-900 font-mono">{formatPosTableLabel(t.tableNumber, t.sectionName)}</div>
                        <div className="text-[9px] font-bold text-gray-500">{t.status === "FREE" ? "Available" : "Running"}</div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
            <div className="flex gap-2 pt-2 border-t shrink-0">
              <button
                onClick={() => setMoveTableModal({ isOpen: false, from: "", to: "" })}
                className="flex-1 py-2.5 bg-gray-100 hover:bg-gray-200 text-gray-800 font-bold text-xs rounded-xl"
              >
                Cancel
              </button>
              <button
                onClick={async () => {
                  if (!moveTableModal.from || !moveTableModal.to) {
                    toast.error("Select both From and To tables");
                    return;
                  }
                  const grp = tableGroups[moveTableModal.from];
                  if (!grp || !grp.orders?.length) {
                    toast.error("No running orders on source table");
                    return;
                  }
                  try {
                    const res = await fetch("/api/orders/update", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        orderIds: grp.orders.map((o: any) => o.id),
                        newTableNumber: moveTableModal.to,
                      }),
                    });
                    const j = await res.json();
                    if (!res.ok || !j.success) {
                      toast.error(j.message || "Failed to move table");
                      return;
                    }
                    toast.success(`Moved ${formatPosTableLabel(moveTableModal.from, getSectionNameForTable(moveTableModal.from, sections))} → ${formatPosTableLabel(moveTableModal.to, getSectionNameForTable(moveTableModal.to, sections))}`);
                    setMoveTableModal({ isOpen: false, from: "", to: "" });
                    fetchOrders();
                  } catch {
                    toast.error("Failed to move table");
                  }
                }}
                className="flex-1 py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-black text-xs rounded-xl shadow"
              >
                Move Table
              </button>
            </div>
          </div>
        </div>
      )}
      {/* QUICK VIEW RUNNING ITEMS MODAL (EYE ICON) */}
      {quickViewTable && tableGroups[quickViewTable] && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4" onClick={() => setQuickViewTable(null)}>
          <div className="bg-white rounded-2xl shadow-xl max-w-sm w-full p-4 space-y-3" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between border-b pb-2">
              <h3 className="font-black text-sm text-gray-900">
                {formatPosTableLabel(quickViewTable, tablesList.find(t => t.tableNumber === quickViewTable)?.sectionName || "")} — Running Items
              </h3>
              <button onClick={() => setQuickViewTable(null)} className="p-1 rounded-lg hover:bg-gray-100 text-gray-500">
                <X size={16} />
              </button>
            </div>
            <div className="max-h-64 overflow-y-auto space-y-1.5 text-xs">
              {tableGroups[quickViewTable].orders.flatMap((ord: any) => {
                let items: any[] = [];
                try { items = typeof ord.items === "string" ? JSON.parse(ord.items) : ord.items; } catch {}
                return (Array.isArray(items) ? items : []).filter((i: any) => i.id !== "NOTE");
              }).map((it: any, idx: number) => (
                <div key={idx} className="flex justify-between items-center py-1 border-b border-gray-100 last:border-0">
                  <span className="font-medium text-gray-800">{it.qty}x {it.name}</span>
                  <span className="font-mono font-bold text-gray-900">₹{roundMoney(Number(it.price) * Number(it.qty))}</span>
                </div>
              ))}
            </div>
            <div className="flex items-center justify-between pt-2 border-t font-black text-sm">
              <span>Grand Total (incl. taxes)</span>
              <span className="font-mono">₹{calcTableGrandTotal(tableGroups[quickViewTable].total)}</span>
            </div>
          </div>
        </div>
      )}
    </StationSecurityGuard>
  );
}

