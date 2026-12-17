"use client";

import { BRAND } from "@/lib/brand";
import { useBilling } from "@/lib/useBilling";
import { acAmount } from "@/lib/billing";
import ApprovalRequests from "@/components/common/ApprovalRequests";
import { usePayment } from "@/lib/usePayment";
import { payQrImage, isStaticQr } from "@/lib/payment";
import { reconcile, setPendingStatus, setPendingRemoved, clearPending } from "@/lib/pendingOps";
import { newKey, enqueueOrder, isNetworkError } from "@/lib/offlineQueue";
import React, { useState, useEffect, useMemo } from "react";
import { useLive } from "@/lib/useLive";
import { 
  Users, Search, Plus, Minus, ArrowLeft, Send, Receipt, 
  RotateCcw, Sparkles, AlertCircle, CheckCircle2, Clock, 
  ChevronRight, Utensils, Coffee, Pizza, Flame, ChefHat, RefreshCw, Printer,
  Bell, DollarSign, Smartphone, QrCode, X
} from "lucide-react";
import toast from "react-hot-toast";
import StationSecurityGuard, { lockCurrentStation } from "@/components/common/StationSecurityGuard";
import { Lock } from "lucide-react";

// Captains List
import { DEFAULT_MENU_ITEMS } from "@/lib/defaultMenu";
import { generateShortCode } from "@/lib/menuSource";
import { getMenuNameChoices } from "@/lib/menuNameChoices";
import {
  TableSection,
  DEFAULT_TABLE_SECTIONS,
  compareTableCodes,
  extractAllTableNumbers,
  formatPosTableLabel,
  getSectionNameForTable,
  normalizeTableCodeForSection,
} from "@/lib/tableConfig";

const DEFAULT_CAPTAINS = [
  "Rahul (Lead Captain)",
  "Manoj (Captain)",
  "Vikram (Captain)",
  "Suresh (Captain)"
];

// Quick-add favourites: resolved against the live menu by exact name so price/veg tag are always real
const TOP_RUNNER_NAMES = ["Packaged Mineral Water (1L)", "Butter Roti", "Butter Naan", "Butter Paratha", "Butter Kulcha", "Dal Tadka", "Paneer Butter Masala", "Jeera Rice (Full)", "Chicken Biryani", "Chicken Chilly", "Masala Papad", "Gulab Jamun"];

export default function CaptainPortal() {
  const pay = usePayment();
  const billing = useBilling();
  const [orders, setOrders] = useState<any[]>([]);
  const [sections, setSections] = useState<TableSection[]>(DEFAULT_TABLE_SECTIONS);
  const [selectedFloor, setSelectedFloor] = useState<string>("ALL");
  const [captainsList, setCaptainsList] = useState<string[]>(DEFAULT_CAPTAINS);
  const [selectedCaptain, setSelectedCaptain] = useState<string>(DEFAULT_CAPTAINS[0]);
  const [selectedTable, setSelectedTable] = useState<string | null>(null);
  const [menuItems, setMenuItems] = useState<any[]>(BRAND.useSampleMenu ? DEFAULT_MENU_ITEMS : []);
  const [statusFilter, setStatusFilter] = useState<"ALL" | "FREE" | "OCCUPIED" | "BILLING">("ALL");
  const [loading, setLoading] = useState(true);
  const [callingTables, setCallingTables] = useState<string[]>([]);

  // Punching Cart state: { [itemId]: { item, qty } }
  const [cart, setCart] = useState<{ [id: string]: { item: any; qty: number } }>({});
  const [menuNameSelections, setMenuNameSelections] = useState<Record<string, string>>({});
  const [cookingNotes, setCookingNotes] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [activeCategory, setActiveCategory] = useState("ALL");
  const [vegFilter, setVegFilter] = useState<"ALL" | "VEG" | "NON_VEG">("ALL");
  const [guestCount, setGuestCount] = useState<number>(2);
  const [isPunching, setIsPunching] = useState(false);

  // Table Shift / Transfer Modal state
  const [isShiftModalOpen, setIsShiftModalOpen] = useState(false);
  const [targetShiftTable, setTargetShiftTable] = useState("");

  // Bill & Settlement Modal state (Cashier Alert vs Direct Settle)
  const [isBillModalOpen, setIsBillModalOpen] = useState(false);
  const [billSettlementTab, setBillSettlementTab] = useState<'options' | 'upi_qr'>('options');
  const [isSettling, setIsSettling] = useState(false);
  const [customerPhone, setCustomerPhone] = useState("");

  // Load orders, menu, and dynamic captains list
  useEffect(() => {
    // 1. Fetch dynamic captains from server
    fetch("/api/admin/captains")
      .then(res => res.json())
      .then(data => {
        if (data.success && Array.isArray(data.captains) && data.captains.length > 0) {
          setCaptainsList(data.captains);
          const savedCaptain = typeof window !== 'undefined' ? localStorage.getItem('wb_selected_captain') : null;
          if (savedCaptain && data.captains.includes(savedCaptain)) {
            setSelectedCaptain(savedCaptain);
          } else {
            setSelectedCaptain(data.captains[0]);
          }
        }
      })
      .catch(() => {});

    // 2. Fetch dynamic floors & tables
    fetch("/api/admin/tables")
      .then(res => res.json())
      .then(data => {
        if (data.success && Array.isArray(data.sections) && data.sections.length > 0) {
          setSections(data.sections);
        }
      })
      .catch(() => {});

    if (typeof window !== 'undefined') {
      const savedCaptain = localStorage.getItem('wb_selected_captain');
      if (savedCaptain) {
        setSelectedCaptain(savedCaptain);
      }
    }
    fetchOrders();
    fetchMenu();

    // 3-second resilient polling so orders and table statuses update automatically
    const pollInterval = setInterval(() => {
      if (!document.hidden) fetchOrders();
    }, 8000);
    fetchCalls();
    const callsInterval = setInterval(() => { if (!document.hidden) fetchCalls(); }, 15000);

    return () => {
      clearInterval(pollInterval);
      clearInterval(callsInterval);
    };
  }, []);

  const fetchOrders = async () => {
    try {
      const res = await fetch("/api/orders?status=received,pending,preparing,ready,served,billing&limit=300", { cache: 'no-store' });
      if (res.ok) {
        const json = await res.json();
        if (json.success && Array.isArray(json.orders)) {
          setOrders(reconcile(json.orders));
        }
      }
      // On failure keep the last known orders on screen; the next poll retries.
    } catch {}
    setLoading(false);
  };

  const knownCallsRef = React.useRef<Set<string> | null>(null);

  const fetchCalls = async () => {
    try {
      const res = await fetch("/api/admin/waiter-calls", { cache: "no-store" });
      if (!res.ok) return;
      const json = await res.json();
      if (!json.success || !Array.isArray(json.calls)) return;
      const tables: string[] = json.calls.map((c: any) => String(c.table));
      if (knownCallsRef.current) {
        for (const t of tables) {
          if (!knownCallsRef.current.has(t)) {
            if (typeof navigator !== 'undefined' && navigator.vibrate) {
              try { navigator.vibrate([150, 80, 150]); } catch (e) {}
            }
            toast(`Table ${t} requested a Captain!`, {
              icon: '🙋‍♂️',
              duration: 6000,
              style: { background: '#1E1B16', color: '#fff', fontWeight: 'bold' }
            });
          }
        }
      }
      knownCallsRef.current = new Set(tables);
      setCallingTables(tables);
    } catch {}
  };

  const dismissCall = (table: string) => {
    setCallingTables(prev => prev.filter(x => x !== table));
    knownCallsRef.current?.delete(table);
    fetch("/api/admin/waiter-calls", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ table }),
    }).catch(() => {});
  };

  // Instant refresh when the server announces a change (polling stays as a safety net)
  useLive((kind) => { if (kind === 'alerts') fetchCalls(); else fetchOrders(); });

  const expandMenuChoices = (list: any[]) =>
    list.flatMap((it) => {
      const choices = getMenuNameChoices(it.name);
      if (!choices.length) return [it];
      return choices.map((c) => ({
        ...it,
        name: c,
        short_code: generateShortCode(c),
        _cartKey: `${it.id}::${c}`,
      }));
    });

  const fetchMenu = async () => {
    try {
      const res = await fetch("/api/menu");
      if (res.ok) {
        const json = await res.json();
        if (json.success && Array.isArray(json.menu) && json.menu.length > 0) {
          const formatted = json.menu
            .filter((d: any) => d.is_available !== false && d.isAvailable !== false)
            .map((d: any) => ({
            id: d.id,
            name: d.name,
            category: d.section || d.category || "Main Course",
            price: d.price,
            isVeg: d.isVeg !== false,
            short_code: d.short_code || generateShortCode(d.name),
            short_code_2: d.short_code_2,
          }));
          setMenuItems(expandMenuChoices(formatted));
          return;
        }
      }
    } catch {}

    // Resilient fallback to sample menu catalog only when enabled
    if (BRAND.useSampleMenu && DEFAULT_MENU_ITEMS && DEFAULT_MENU_ITEMS.length > 0) {
      const formatted = DEFAULT_MENU_ITEMS.map((d: any) => ({
        id: d.id,
        name: d.name,
        category: d.category || "Main Course",
        price: d.price,
        isVeg: d.isVeg !== false,
        short_code: d.short_code || generateShortCode(d.name),
      }));
      setMenuItems(expandMenuChoices(formatted));
    }
  };

  const getCaptainTableLabel = (tNum: string) =>
    formatPosTableLabel(tNum, getSectionNameForTable(tNum, sections));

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
        startTime: order.created_at
      };
    }
    tableGroups[t].orders.push(order);
    tableGroups[t].total += Number(order.total_amount || 0);
    if (order.status === "billing") {
      tableGroups[t].requestedBill = true;
    }
  });

  // Dynamic Dine-in Tables (ordered identically to POS floor sections)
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
    const sectionName = getSectionNameForTable(tNum, sections);

    let elapsedMinutes = 0;
    if (group?.startTime) {
      const diffMs = Date.now() - new Date(group.startTime).getTime();
      elapsedMinutes = Math.max(1, Math.floor(diffMs / 60000));
    }

    return {
      tableNumber: tNum,
      status,
      group,
      sectionName,
      total: group ? group.total : 0,
      elapsedMinutes,
      itemCount: group ? group.orders.reduce((acc: number, o: any) => {
        try {
          const parsed = typeof o.items === "string" ? JSON.parse(o.items) : o.items;
          return acc + (Array.isArray(parsed) ? parsed.filter((i: any) => i.id !== "NOTE").length : 0);
        } catch (e) {
          return acc;
        }
      }, 0) : 0,
      startTime: group?.startTime
    };
  });

  // Filtered by Floor and Status
  const floorFilteredTables = tablesList.filter(t => {
    if (selectedFloor === "ALL") return true;
    const sec = sections.find(s => s.id === selectedFloor);
    return sec?.tables.includes(t.tableNumber);
  });

  const filteredTables = floorFilteredTables.filter(t => {
    if (statusFilter === "ALL") return true;
    return t.status === statusFilter;
  });

  // Categories (dynamically filtered by current Veg/Non-Veg preference)
  const categories = useMemo(() => {
    const relevant = vegFilter === "ALL" 
      ? menuItems 
      : vegFilter === "VEG" 
      ? menuItems.filter(m => m.isVeg) 
      : menuItems.filter(m => !m.isVeg);
    const unique = Array.from(new Set(relevant.map(m => m.category).filter(Boolean)));
    return ["ALL", ...unique];
  }, [menuItems, vegFilter]);

  // Auto-reset category if it has no dishes in the current diet filter
  useEffect(() => {
    if (activeCategory !== "ALL" && !categories.includes(activeCategory)) {
      setActiveCategory("ALL");
    }
  }, [categories, activeCategory]);

  // Cart Helpers
  const lastAddedCartKeyRef = React.useRef<string | null>(null);

  const addToCart = (item: any) => {
    const sourceName = item.menuBaseName || item.name;
    const choices = getMenuNameChoices(sourceName);
    const selectedName = choices.length ? (item.name !== sourceName ? item.name : menuNameSelections[item.id]) : item.name;
    if (choices.length && !selectedName) {
      toast.error("Choose the dish option before adding it");
      return;
    }
    const cartKey = item._cartKey || (choices.length ? `${item.id}::${selectedName}` : String(item.id));
    const selectedItem = { ...item, name: selectedName, menuBaseName: sourceName, _cartKey: cartKey };
    if (typeof window !== 'undefined' && 'vibrate' in navigator) {
      navigator.vibrate(15);
    }
    lastAddedCartKeyRef.current = cartKey;
    setSearchQuery("");
    setCart(prev => ({
      ...prev,
      [cartKey]: {
        item: selectedItem,
        qty: Math.round(((prev[cartKey]?.qty || 0) + 1) * 1000) / 1000
      }
    }));
  };

  const removeFromCart = (itemId: string, preferredName?: string) => {
    if (typeof window !== 'undefined' && 'vibrate' in navigator) {
      navigator.vibrate(15);
    }
    setCart(prev => {
      const preferredKey = preferredName
        ? Object.keys(prev).find(key => (key === itemId || key.startsWith(`${itemId}::`)) && prev[key]?.item?.name === preferredName)
        : undefined;
      const selectedKey = menuNameSelections[itemId] ? `${itemId}::${menuNameSelections[itemId]}` : "";
      const keys = Object.keys(prev).filter(key => key === itemId || key.startsWith(`${itemId}::`));
      const matchedKey = preferredKey || (selectedKey && prev[selectedKey] ? selectedKey : keys[keys.length - 1]);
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
          qty: Math.round((existing.qty - 1) * 1000) / 1000
        }
      };
    });
  };

  const repeatOrder = (order: any) => {
    let items: any[] = [];
    try {
      items = typeof order.items === "string" ? JSON.parse(order.items) : order.items;
    } catch {
      items = [];
    }

    const repeatItems = Array.isArray(items)
      ? items.filter(i => i && i.id !== "NOTE" && i.id !== "DUE_PAYMENT")
      : [];
    if (repeatItems.length === 0) {
      toast.error("No repeatable items found");
      return;
    }

    setCart(prev => {
      const next = { ...prev };
      repeatItems.forEach((it: any) => {
        const id = String(it.id);
        const rawQty = Number(it.qty || 1);
        const qty = Number.isFinite(rawQty) && rawQty > 0 ? Math.round(rawQty * 1000) / 1000 : 1;
        const menuItem = menuItems.find(m => String(m.id) === id);
        const item = menuItem ? { ...menuItem, name: it.name || menuItem.name, menuBaseName: menuItem.name } : it;
        const cartKey = item.name !== item.menuBaseName ? `${id}::${item.name}` : id;
        item._cartKey = cartKey;
        next[cartKey] = {
          item,
          qty: Math.round(((next[cartKey]?.qty || 0) + qty) * 1000) / 1000,
        };
      });
      return next;
    });
    toast.success(`KOT #${order.order_number || order.id} added to cart`);
  };

  const cartItems = Object.values(cart);
  const cartItemCount = Math.round(cartItems.reduce((acc, c) => acc + c.qty, 0) * 1000) / 1000;
  const cartSubtotal = Math.round(cartItems.reduce((acc, c) => acc + (c.item.price * c.qty), 0) * 100) / 100;

  // Send / Punch KOT to Kitchen via backend API
  const handlePunchKOT = async () => {
    if (!selectedTable) return;
    if (cartItems.length === 0) return toast.error("Please add items to punch KOT");
    if (isPunching) return;

    setIsPunching(true);

    const formattedItems = cartItems.map(c => ({
      id: c.item.id,
      name: c.item.name,
      price: c.item.price,
      qty: c.qty,
      image: null,
      ...(c.item.note?.trim() ? { note: c.item.note.trim() } : {}),
    }));

    if (cookingNotes.trim()) {
      formattedItems.push({
        id: "NOTE",
        name: `Captain Note (${selectedCaptain}): ${cookingNotes.trim()}`,
        price: 0,
        qty: 1,
        image: null
      });
    }

    try {
      const orderBody = { table_number: selectedTable, items: formattedItems };
      const idemKey = newKey();
      let res: Response;
      try {
        res = await fetch("/api/orders", {
          method: "POST",
          headers: { "Content-Type": "application/json", "Idempotency-Key": idemKey },
          body: JSON.stringify(orderBody)
        });
      } catch (netErr) {
        if (isNetworkError(netErr)) {
          // No connection: keep the order on this device and send it automatically when back online
          enqueueOrder(idemKey, orderBody);
          toast("Offline — order saved on this device, will reach the kitchen automatically", { icon: "📶", duration: 5000 });
          setCart({});
          setCookingNotes("");
          return null;
        }
        throw netErr;
      }

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.message || "Failed to punch KOT");
      }

      const orderNumber = data.orderNumber || Math.floor(1000 + Math.random() * 9000);

      toast.success(`KOT #${orderNumber} Punched for ${getCaptainTableLabel(selectedTable)}!`, {
        icon: "🚀",
        duration: 4000
      });

      // Clear cart
      setCart({});
      setCookingNotes("");
      fetchOrders();
    } catch (err: any) {
      toast.error(err.message || "Failed to punch KOT");
    } finally {
      setIsPunching(false);
    }
  };

  // Option 1: Alert Cashier Counter (Standard Fine-Dine)
  const handleAlertCashier = async (tableNum: string) => {
    const group = tableGroups[tableNum];
    if (!group || group.orders.length === 0) return;

    try {
      const orderIds = group.orders.map((o: any) => o.id);
      const staffPin = typeof window !== 'undefined' ? (sessionStorage.getItem('wb_station_pin') || '1234') : '1234';
      const res = await fetch('/api/orders/update', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-staff-pin': staffPin
        },
        body: JSON.stringify({
          orderIds,
          status: 'billing'
        })
      });
      const data = await res.json();
      if (!data.success) throw new Error(data.message || 'Failed to alert cashier');

      toast.success(`Bill Requested for Table ${tableNum}! Cashier alerted to print slip.`, {
        icon: "🔔",
        duration: 4000
      });
      fetchOrders();
    } catch (e: any) {
      toast.error(e.message || "Failed to request bill");
    }
  };

  // Option 2: Direct Settle at Table (Cash / UPI)
  const handleDirectSettle = async (tableNum: string, paymentMethod: 'CASH' | 'UPI') => {
    const group = tableGroups[tableNum];
    if (!group || group.orders.length === 0) return;

    setIsSettling(true);
    try {
      const orderIds = group.orders.map((o: any) => o.id);
      const subtotal = Math.round(group.total || 0);
      const acC = acAmount(subtotal, billing);
      const gst = Math.round((subtotal + acC) * 0.05);
      const serviceCharge = Math.round(subtotal * 0.05);
      const grandTotal = subtotal + acC + gst + serviceCharge;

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
          customerPhone: customerPhone.trim() || undefined,
          subtotal,
          gst,
          serviceCharge,
          grandTotal
        })
      });
      const data = await res.json();
      if (!data.success) throw new Error(data.message || 'Failed to settle table');

      toast.success(`Table ${tableNum} Settled via ${paymentMethod} (₹${grandTotal})! Table is now Available.`, {
        icon: "✅",
        duration: 4500
      });

      setIsBillModalOpen(false);
      setBillSettlementTab('options');
      setCustomerPhone("");
      setSelectedTable(null);
      fetchOrders();
    } catch (e: any) {
      toast.error(e.message || "Failed to settle table");
    } finally {
      setIsSettling(false);
    }
  };

  // Transfer / Shift Table
  const handleShiftTable = async () => {
    if (!selectedTable || !targetShiftTable) return;
    if (selectedTable === targetShiftTable) return toast.error("Choose a different table");
    const group = tableGroups[selectedTable];
    if (!group || group.orders.length === 0) return;

    try {
      const orderIds = group.orders.map((o: any) => o.id);
      const staffPin = typeof window !== 'undefined' ? (sessionStorage.getItem('wb_station_pin') || '1234') : '1234';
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

      toast.success(`${getCaptainTableLabel(selectedTable)} successfully shifted to ${getCaptainTableLabel(targetShiftTable)}!`, {
        icon: "🔄"
      });

      setIsShiftModalOpen(false);
      setSelectedTable(targetShiftTable);
      setTargetShiftTable("");
      fetchOrders();
    } catch (e: any) {
      toast.error("Failed to shift table");
    }
  };

  // Filtered Menu Items (Category, Search Query & Veg/Non-Veg Toggle)
  const normalizedSearch = searchQuery.trim().toLowerCase();
  const exactShortCodeMatch = normalizedSearch
    ? menuItems.find(item =>
        String(item.short_code || "").toLowerCase() === normalizedSearch ||
        String(item.short_code_2 || "").toLowerCase() === normalizedSearch
      )
    : undefined;
  const collapseRepeats = (s: string) => s.replace(/(.)\1+/g, '$1');
  const filteredMenuItems = menuItems.filter(item => {
    const matchesCategory = activeCategory === "ALL" || item.category === activeCategory;
    const itemNameLower = String(item.name || "").toLowerCase();
    const matchesSearch = !normalizedSearch ||
      itemNameLower.includes(normalizedSearch) ||
      collapseRepeats(itemNameLower).includes(collapseRepeats(normalizedSearch)) ||
      String(item.short_code || "").toLowerCase().includes(normalizedSearch) ||
      String(item.short_code_2 || "").toLowerCase().includes(normalizedSearch);
    const matchesVeg = vegFilter === "ALL" 
      ? true 
      : vegFilter === "VEG" 
      ? item.isVeg === true 
      : item.isVeg === false;
    return (matchesCategory || exactShortCodeMatch?.id === item.id) && matchesSearch && matchesVeg;
  }).sort((a, b) => {
    const aExact = exactShortCodeMatch?.id === a.id ? 1 : 0;
    const bExact = exactShortCodeMatch?.id === b.id ? 1 : 0;
    return bExact - aExact;
  });

  const handleSearchKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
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
    if (!selectedTable) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "F3" || e.key === "F6") {
        e.preventDefault();
        if (Object.keys(cart).length > 0 && !isPunching) {
          handlePunchKOT();
        }
        return;
      }
      if (e.key !== "Enter" || e.repeat) return;
      const tag = (document.activeElement as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || tag === "BUTTON") return;
      const key = lastAddedCartKeyRef.current;
      if (key && cart[key]) {
        e.preventDefault();
        addToCart(cart[key].item);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectedTable, cart, isPunching]);

  const selectedGroup = selectedTable ? tableGroups[selectedTable] : null;

  return (
    <StationSecurityGuard stationName="Captain / Waiter App" stationRole="Waiters & Floor Stewards">
      <ApprovalRequests />
      <div className="min-h-screen bg-gray-100 flex flex-col overflow-x-hidden w-full max-w-full">
        {/* Top Header Bar */}
        <div className="bg-[#1E1B16] text-white sticky top-0 z-40 px-3 sm:px-4 py-2.5 sm:py-3 shadow-md flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <div className="hidden min-[380px]:flex shrink-0 w-10 h-10 rounded-xl bg-zinc-800 text-white flex items-center justify-center font-bold text-lg shadow-xs border border-zinc-700">
              <ChefHat size={20} strokeWidth={1.75} />
            </div>
            <div className="min-w-0">
              <h1 className="font-playfair font-bold text-sm sm:text-base tracking-wide flex items-center gap-1.5 whitespace-nowrap">
                Captain
                <span className="text-[10px] bg-green-500/20 text-green-400 border border-green-500/30 px-2 py-0.5 rounded-full font-sans font-bold">
                  LIVE
                </span>
              </h1>
              <p className="hidden sm:block text-[11px] text-gray-400">{BRAND.name} • Waiter POS</p>
            </div>
          </div>

          {/* Captain Selector & Lock Station */}
          <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 shrink">
            <select
              value={selectedCaptain}
              onChange={e => {
                const val = e.target.value;
                setSelectedCaptain(val);
                if (typeof window !== 'undefined') {
                  localStorage.setItem('wb_selected_captain', val);
                }
                toast.success(`Active Captain: ${val}`, { icon: "👤" });
              }}
              className="min-w-0 max-w-[140px] sm:max-w-none truncate bg-white/10 text-white text-xs font-bold py-1.5 px-2 sm:px-3 rounded-xl border border-white/20 focus:outline-none focus:ring-1 focus:ring-[#A18D6D] cursor-pointer"
            >
              {captainsList.map(c => (
                <option key={c} value={c} className="bg-gray-900 text-white">
                  {c}
                </option>
              ))}
            </select>

            <button
              onClick={() => lockCurrentStation()}
              className="shrink-0 flex items-center gap-1 py-1.5 px-2.5 bg-red-500/20 hover:bg-red-500/30 text-red-300 border border-red-500/30 rounded-xl text-xs font-bold transition active:scale-95"
              title="Lock tablet station immediately"
            >
              <Lock size={13} />
              <span className="hidden sm:inline">Lock</span>
            </button>
          </div>
        </div>

      {/* VIEW 1: TABLE FLOOR OVERVIEW (When no table selected) */}
      {!selectedTable && (
        <div className="flex-1 p-3 sm:p-4 max-w-5xl mx-auto w-full space-y-4 pb-28 sm:pb-12">
          {/* Floor & Section Filter Bar */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-none">
            <button
              onClick={() => setSelectedFloor("ALL")}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition ${
                selectedFloor === "ALL"
                  ? "bg-[#1E1B16] text-[#F8F5F0] shadow-sm"
                  : "bg-white text-gray-700 border border-gray-200 hover:bg-gray-50"
              }`}
            >
              All Floors ({tablesList.length})
            </button>
            {sections.map(s => (
              <button
                key={s.id}
                onClick={() => setSelectedFloor(s.id)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition ${
                  selectedFloor === s.id
                    ? "bg-[#1E1B16] text-[#F8F5F0] shadow-sm"
                    : "bg-white text-gray-700 border border-gray-200 hover:bg-gray-50"
                }`}
              >
                {s.name} ({s.tables.length})
              </button>
            ))}
          </div>

          {/* Status Filter Bar (Responsive 4-col Grid + Refresh) */}
          <div className="flex items-center gap-1.5">
            <div className="grid grid-cols-4 gap-1 flex-1 text-[11px] sm:text-xs font-bold">
              <button
                onClick={() => setStatusFilter("ALL")}
                className={`py-1.5 px-0.5 sm:px-3 rounded-xl transition text-center truncate ${
                  statusFilter === "ALL" ? "bg-gray-900 text-white shadow font-extrabold" : "bg-white text-gray-700 border"
                }`}
              >
                All ({floorFilteredTables.length})
              </button>
              <button
                onClick={() => setStatusFilter("FREE")}
                className={`py-1.5 px-0.5 sm:px-3 rounded-xl transition text-center truncate flex items-center justify-center gap-1 ${
                  statusFilter === "FREE" ? "bg-green-600 text-white shadow font-extrabold" : "bg-white text-green-700 border border-green-200"
                }`}
              >
                <span className="w-1.5 h-1.5 rounded-full bg-green-500 shrink-0"></span>
                <span className="truncate">Free ({floorFilteredTables.filter(t => t.status === "FREE").length})</span>
              </button>
              <button
                onClick={() => setStatusFilter("OCCUPIED")}
                className={`py-1.5 px-0.5 sm:px-3 rounded-xl transition text-center truncate flex items-center justify-center gap-1 ${
                  statusFilter === "OCCUPIED" ? "bg-blue-600 text-white shadow font-extrabold" : "bg-white text-blue-700 border border-blue-200"
                }`}
              >
                <span className="w-1.5 h-1.5 rounded-full bg-blue-500 shrink-0"></span>
                <span className="truncate">Dining ({floorFilteredTables.filter(t => t.status === "OCCUPIED").length})</span>
              </button>
              <button
                onClick={() => setStatusFilter("BILLING")}
                className={`py-1.5 px-0.5 sm:px-3 rounded-xl transition text-center truncate flex items-center justify-center gap-1 ${
                  statusFilter === "BILLING" ? "bg-amber-600 text-white shadow font-extrabold" : "bg-white text-amber-700 border border-amber-200"
                }`}
              >
                <span className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0"></span>
                <span className="truncate">Bill ({floorFilteredTables.filter(t => t.status === "BILLING").length})</span>
              </button>
            </div>

            <button
              onClick={fetchOrders}
              className="p-2 bg-white border border-gray-200 rounded-xl text-gray-600 hover:text-gray-900 shadow-sm shrink-0"
              title="Refresh"
            >
              <RefreshCw size={14} />
            </button>
          </div>

          {/* Urgent Waiter Call Banner */}
          {callingTables.length > 0 && (
            <div className="bg-amber-400 border border-amber-500 text-amber-950 p-3 sm:p-4 rounded-2xl shadow-md flex flex-wrap items-center justify-between gap-3 animate-pulse">
              <div className="flex items-center gap-2">
                <Bell className="w-5 h-5 text-amber-950 animate-bounce shrink-0" />
                <span className="font-extrabold text-xs sm:text-sm">Guest Calling Captain:</span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {callingTables.map(t => (
                    <span key={t} className="bg-amber-950 text-amber-200 px-2 py-0.5 rounded-lg text-xs font-bold font-mono">
                      {getCaptainTableLabel(t)}
                    </span>
                  ))}
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                {callingTables.map(t => (
                  <button
                    key={t}
                    onClick={() => {
                      dismissCall(t);
                      toast.success(`Attending ${getCaptainTableLabel(t)}!`, { icon: '🏃‍♂️' });
                    }}
                    className="bg-amber-950 hover:bg-black text-amber-100 px-3 py-1.5 rounded-xl text-xs font-bold transition active:scale-95 shadow-2xs"
                  >
                    ✓ Attend {getCaptainTableLabel(t)}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Tables Floor Grid (Grouped by Floor Section matching POS) */}
          <div className="space-y-4">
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
                    const isCalling = callingTables.includes(t.tableNumber);

                    return (
                      <button
                        key={t.tableNumber}
                        onClick={() => {
                          setSelectedTable(t.tableNumber);
                          setCart({});
                          setCookingNotes("");
                          if (isCalling) {
                            dismissCall(t.tableNumber);
                          }
                        }}
                        className={`relative p-2 rounded-xl border-2 text-left flex flex-col justify-between transition-all active:scale-[0.98] shadow-xs h-[86px] sm:h-[92px] overflow-hidden ${
                          isCalling
                            ? "bg-red-50 border-red-500 ring-2 ring-red-400 animate-pulse"
                            : isBilling
                            ? "bg-emerald-300 border-emerald-600 ring-2 ring-emerald-400 shadow-emerald-100"
                            : isOccupied
                            ? "bg-yellow-300 border-yellow-500 hover:bg-yellow-400/90 shadow-xs"
                            : "bg-white border-gray-200 hover:border-gray-400"
                        }`}
                      >
                        <div className="flex items-start justify-between w-full gap-1">
                          <div>
                            <span className="text-sm sm:text-base font-black text-gray-900 font-mono leading-tight block">
                              {formatPosTableLabel(t.tableNumber, t.sectionName)}
                            </span>
                            {isFree && !isCalling && (
                              <div className="flex items-center gap-1 mt-0.5">
                                <span className="w-1.5 h-1.5 rounded-full bg-emerald-700"></span>
                                <span className="text-[9px] sm:text-[10px] font-bold text-emerald-950">Available</span>
                              </div>
                            )}
                          </div>

                          {isCalling ? (
                            <span className="text-[8px] sm:text-[9px] font-extrabold uppercase bg-red-600 text-white px-1.5 py-0.5 rounded-full shadow-xs shrink-0">
                              Call
                            </span>
                          ) : isBilling ? (
                            <span className="text-[8px] sm:text-[9px] font-extrabold uppercase bg-emerald-700 text-white px-1.5 py-0.5 rounded-full shadow-xs shrink-0">
                              Bill
                            </span>
                          ) : isOccupied ? (
                            <span className="text-[8px] sm:text-[9px] font-bold uppercase bg-yellow-500 text-yellow-950 border border-yellow-600 px-1.5 py-0.5 rounded-full shrink-0">
                              Dining
                            </span>
                          ) : null}
                        </div>

                        {isOccupied && (
                          <div className="my-0.5 px-1.5 py-0.5 bg-yellow-200/80 rounded-md border border-yellow-500/50">
                            <div className="flex items-baseline justify-between leading-tight">
                              <span className="text-[9px] text-yellow-950 font-bold">{t.itemCount} Items · {t.elapsedMinutes}m</span>
                              <span className="text-xs font-black text-yellow-950 font-mono">₹{t.total}</span>
                            </div>
                          </div>
                        )}

                        {isBilling && (
                          <div className="my-0.5 px-1.5 py-0.5 bg-emerald-200/80 rounded-md border border-emerald-600/50">
                            <div className="flex items-baseline justify-between leading-tight">
                              <span className="text-[9px] text-emerald-950 font-bold">{t.itemCount} Items · Bill</span>
                              <span className="text-xs font-black text-emerald-950 font-mono">₹{t.total}</span>
                            </div>
                          </div>
                        )}

                        {isFree && (
                          <div className="flex items-center justify-end text-[9px] font-bold text-emerald-700">
                            Take Order ›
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

      {/* VIEW 2: SELECTED TABLE ORDERING & RUNNING KOT PUNCH */}
      {selectedTable && (
        <div className="flex-1 flex flex-col bg-gray-50 max-w-4xl mx-auto w-full pb-56">
          {/* Table Header Bar */}
          <div className="bg-white border-b border-gray-200 p-2.5 sm:p-3.5 px-3 sm:px-4 sticky top-14 z-30 flex flex-wrap items-center justify-between gap-2 shadow-xs">
            <div className="flex items-center gap-2 min-w-0">
              <button
                onClick={() => setSelectedTable(null)}
                className="p-1.5 hover:bg-gray-100 rounded-xl text-gray-700 shrink-0"
              >
                <ArrowLeft size={20} />
              </button>
              <div className="min-w-0">
                <h2 className="text-lg sm:text-xl font-black text-gray-900 flex items-center gap-1.5 font-mono whitespace-nowrap">
                  <span>{getCaptainTableLabel(selectedTable)}</span>
                  {selectedGroup ? (
                    <span className="text-[11px] bg-blue-100 text-blue-800 font-bold px-2 py-0.5 rounded-full whitespace-nowrap">
                      ₹{selectedGroup.total} Running
                    </span>
                  ) : (
                    <span className="text-[11px] bg-green-100 text-green-800 font-bold px-2 py-0.5 rounded-full whitespace-nowrap">
                      New Seating
                    </span>
                  )}
                </h2>
                <p className="text-[11px] text-gray-500 truncate">Captain: {selectedCaptain}</p>
              </div>
            </div>

            {/* Table Actions Menu */}
            <div className="flex items-center gap-1.5 shrink-0">
              {selectedGroup && (
                <>
                  <button
                    onClick={() => setIsShiftModalOpen(true)}
                    className="p-2 text-xs font-bold text-gray-700 bg-gray-100 hover:bg-gray-200 rounded-xl flex items-center gap-1"
                    title="Shift to Another Table"
                  >
                    <RotateCcw size={14} /> Shift
                  </button>
                  <button
                    onClick={() => {
                      setIsBillModalOpen(true);
                    }}
                    className={`px-3 py-1.5 text-xs font-bold rounded-xl flex items-center gap-1.5 border transition ${
                      selectedGroup.requestedBill
                        ? "text-amber-900 bg-amber-200 hover:bg-amber-300 border-amber-400 ring-2 ring-amber-300 animate-pulse"
                        : "text-amber-800 bg-amber-100 hover:bg-amber-200 border-amber-300 shadow-xs"
                    }`}
                  >
                    <Receipt size={14} />
                    <span>{selectedGroup.requestedBill ? "⏳ Bill Requested" : "🧾 Request Bill"}</span>
                  </button>
                </>
              )}
            </div>
          </div>

          <div className="p-4 space-y-5">
            {/* 1. RUNNING KOTs (If Table is already occupied) */}
            {selectedGroup && selectedGroup.orders.length > 0 && (
              <div className="bg-white p-4 rounded-2xl border border-blue-200 shadow-sm space-y-3">
                <div className="flex items-center justify-between border-b border-gray-100 pb-2">
                  <h3 className="text-sm font-bold text-gray-900 flex items-center gap-2">
                    <Utensils size={16} className="text-blue-600" />
                    Running Orders in Kitchen ({selectedGroup.orders.length} KOTs)
                  </h3>
                  <span className="text-xs font-extrabold text-blue-700">
                    Total: ₹{selectedGroup.total}
                  </span>
                </div>

                <div className="space-y-2 max-h-48 overflow-y-auto">
                  {selectedGroup.orders.map((ord: any) => {
                    let items: any[] = [];
                    try {
                      items = typeof ord.items === "string" ? JSON.parse(ord.items) : ord.items;
                    } catch (e) {}

                    return (
                      <div key={ord.id} className="bg-gray-50 p-2.5 rounded-xl text-xs space-y-1">
                        <div className="flex justify-between font-bold text-gray-500 text-[11px]">
                          <span>KOT #{ord.order_number || String(ord.id).slice(0, 4)}</span>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => repeatOrder(ord)}
                              className="px-2 py-1 rounded-lg bg-blue-100 text-blue-800 font-extrabold hover:bg-blue-200"
                            >
                              Repeat KOT
                            </button>
                            <span className="uppercase text-blue-600 font-extrabold">{ord.status}</span>
                          </div>
                        </div>
                        {Array.isArray(items) && items.filter(i => i.id !== "NOTE").map((it, idx) => (
                          <div key={idx} className="flex justify-between text-gray-800">
                            <span>{it.qty}x {it.name}</span>
                            <span className="font-semibold">₹{Math.round(it.price * it.qty * 100) / 100}</span>
                          </div>
                        ))}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* 2. FAST ITEM SEARCH & CATEGORIES */}
            <div className="space-y-3">
              <div className="relative">
                <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400" size={17} />
                <input
                  type="text"
                  autoFocus
                  placeholder="Search dishes or short code (e.g. vh, mb)..."
                  value={searchQuery}
                  onChange={e => setSearchQuery(e.target.value)}
                  onKeyDown={handleSearchKeyDown}
                  className="w-full pl-10 pr-4 py-2.5 text-sm bg-white border border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-gray-900/10 shadow-xs"
                />
              </div>

              {/* Veg / Non-Veg Quick Switcher Bar */}
              <div className="flex items-center justify-between gap-2 pt-0.5 min-w-0">
                <div className="flex items-center p-1 min-w-0 bg-white border border-gray-200 rounded-2xl shadow-2xs">
                  <button
                    type="button"
                    onClick={() => setVegFilter("ALL")}
                    className={`px-2.5 sm:px-3 py-1.5 rounded-xl text-xs font-bold transition-all whitespace-nowrap ${
                      vegFilter === "ALL"
                        ? "bg-gray-900 text-white shadow-xs"
                        : "text-gray-600 hover:text-gray-900 hover:bg-gray-50"
                    }`}
                  >
                    All
                  </button>
                  <button
                    type="button"
                    onClick={() => setVegFilter("VEG")}
                    className={`px-2.5 sm:px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1 whitespace-nowrap ${
                      vegFilter === "VEG"
                        ? "bg-emerald-600 text-white shadow-xs"
                        : "text-emerald-700 hover:bg-emerald-50"
                    }`}
                  >
                    <span className="w-2 h-2 rounded-full bg-emerald-400 ring-2 ring-emerald-200"></span>
                    Veg
                  </button>
                  <button
                    type="button"
                    onClick={() => setVegFilter("NON_VEG")}
                    className={`px-2.5 sm:px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1 whitespace-nowrap ${
                      vegFilter === "NON_VEG"
                        ? "bg-rose-600 text-white shadow-xs"
                        : "text-rose-700 hover:bg-rose-50"
                    }`}
                  >
                    <span className="w-2 h-2 rounded-full bg-rose-400 ring-2 ring-rose-200"></span>
                    Non-Veg
                  </button>
                </div>

                <div className="text-[11px] font-bold text-gray-500 bg-white border border-gray-200 px-2 py-1.5 rounded-xl shadow-2xs shrink-0 whitespace-nowrap">
                  <strong className="text-gray-900">{filteredMenuItems.length}</strong> dishes
                </div>
              </div>

              {/* Quick 8 Top Favorites / High-Runners Strip */}
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px] font-bold text-gray-500 uppercase tracking-wider">
                  <span className="flex items-center gap-1 text-amber-700">⚡ Top Runners (1-Tap KOT)</span>
                  <span className="text-[10px] text-gray-400">1-Tap Fast Add</span>
                </div>
                <div className="flex items-center gap-1.5 overflow-x-auto pb-1.5 no-scrollbar">
                  {TOP_RUNNER_NAMES.map(n => menuItems.find((m: any) => String(m.name).toLowerCase() === n.toLowerCase())).filter((m: any) => m && (vegFilter === "ALL" || (vegFilter === "VEG" ? m.isVeg === true : m.isVeg === false))).map((match: any) => (
                    <button
                      key={match.id}
                      type="button"
                      onClick={() => {
                        if (typeof window !== 'undefined' && 'vibrate' in navigator) {
                          navigator.vibrate(15);
                        }
                        addToCart(match);
                        toast.success(`+1 ${match.name}`, { duration: 1000, icon: '⚡' });
                      }}
                      className="shrink-0 px-3 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-900 text-xs font-bold transition active:scale-95 flex items-center gap-1.5 shadow-2xs"
                    >
                      <span className={`w-2 h-2 rounded-full ${match.isVeg ? "bg-emerald-500" : "bg-rose-500"}`}></span>
                      <span className="whitespace-nowrap">{match.name}</span>
                      <span className="text-[10px] bg-amber-200/80 px-1.5 py-0.5 rounded-md font-mono text-amber-950">₹{match.price}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Category Pills */}
              <div className="flex items-center gap-2 overflow-x-auto pb-1">
                {categories.map(cat => (
                  <button
                    key={cat}
                    onClick={() => setActiveCategory(cat)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition ${
                      activeCategory === cat
                        ? "bg-gray-900 text-white shadow-sm"
                        : "bg-white text-gray-700 border border-gray-200 hover:bg-gray-50"
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            </div>

            {/* 3. MENU ITEMS FAST PUNCH LIST */}
            <div className="space-y-2">
              <h4 className="text-xs font-bold text-gray-400 uppercase tracking-wider">
                Select Items to Add
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {filteredMenuItems.length === 0 ? (
                  <div className="col-span-full p-8 text-center bg-white rounded-2xl border border-gray-200">
                    <Utensils size={32} className="mx-auto text-gray-300 mb-2" />
                    <div className="font-bold text-gray-700 text-sm">
                      No {vegFilter === "VEG" ? "Pure Veg" : vegFilter === "NON_VEG" ? "Non-Veg" : ""} dishes found
                    </div>
                    <p className="text-xs text-gray-400 mt-1">
                      Try selecting another category or clearing search filters.
                    </p>
                    <button
                      type="button"
                      onClick={() => { setVegFilter("ALL"); setActiveCategory("ALL"); setSearchQuery(""); }}
                      className="mt-3 px-3.5 py-1.5 bg-gray-900 text-white rounded-xl text-xs font-bold hover:bg-black transition shadow-xs"
                    >
                      Show All Dishes
                    </button>
                  </div>
                ) : (
                  filteredMenuItems.map((item, idx) => {
                  const qtyInCart = cart[item._cartKey || String(item.id)]?.qty || 0;
                  const nameChoices = getMenuNameChoices(item.name);

                  return (
                    <div
                      key={`${item._cartKey || item.id}-${idx}`}
                      className={`p-3 rounded-xl border flex items-center justify-between transition-all ${
                        qtyInCart > 0
                          ? "bg-amber-50/60 border-[#A18D6D] ring-1 ring-[#A18D6D]"
                          : "bg-white border-gray-200"
                      }`}
                    >
                      <div className="flex items-center gap-2.5 flex-1 pr-2">
                        <span className={`w-3.5 h-3.5 border flex items-center justify-center shrink-0 ${
                          item.isVeg ? "border-green-600" : "border-red-600"
                        }`}>
                          <span className={`w-1.5 h-1.5 rounded-full ${
                            item.isVeg ? "bg-green-600" : "bg-red-600"
                          }`}></span>
                        </span>
                        <div>
                          <div className="font-bold text-gray-900 text-xs sm:text-sm leading-tight">
                            {item.name}
                          </div>
                          {nameChoices.length > 0 && (
                            <select
                              value={menuNameSelections[item.id] || ""}
                              onChange={(event) => setMenuNameSelections(prev => ({ ...prev, [item.id]: event.target.value }))}
                              className="mt-1.5 w-full max-w-44 rounded-lg border border-[#d8cbb7] bg-white px-2 py-1.5 text-[10px] font-bold text-gray-800"
                              aria-label={`Choose ${item.name} option`}
                            >
                              <option value="">Choose option</option>
                              {nameChoices.map(choice => <option key={choice} value={choice}>{choice}</option>)}
                            </select>
                          )}
                          <div className="font-extrabold text-xs text-[#A18D6D] mt-0.5">
                            ₹{item.price}
                          </div>
                        </div>
                      </div>

                      {/* Quantity Controls */}
                      <div className="flex items-center gap-2 shrink-0">
                        {qtyInCart > 0 ? (
                          <div className="flex items-center gap-2 bg-gray-900 text-white rounded-xl p-1 shadow-xs">
                            <button
                              onClick={() => removeFromCart(item.id)}
                              className="w-7 h-7 flex items-center justify-center hover:bg-white/20 rounded-lg active:scale-90"
                            >
                              <Minus size={14} />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                const val = window.prompt(`Enter quantity for ${item.name}:`, String(qtyInCart));
                                if (val !== null) {
                                  const rawParsed = parseFloat(val.trim());
                                  const parsed = Number.isFinite(rawParsed) ? Math.round(rawParsed * 1000) / 1000 : NaN;
                                  if (!isNaN(parsed) && parsed >= 0) {
                                    const selectedName = nameChoices.length ? menuNameSelections[item.id] : item.name;
                                    if (nameChoices.length && !selectedName) {
                                      toast.error("Choose the dish option first");
                                      return;
                                    }
                                    const cartKey = nameChoices.length ? `${item.id}::${selectedName}` : String(item.id);
                                    const selectedItem = { ...item, name: selectedName, menuBaseName: item.name, _cartKey: cartKey };
                                    setCart(prev => {
                                      const copy = { ...prev };
                                      if (parsed === 0) {
                                        delete copy[cartKey];
                                      } else {
                                        copy[cartKey] = { item: selectedItem, qty: parsed };
                                      }
                                      return copy;
                                    });
                                  }
                                }
                              }}
                              className="font-extrabold text-sm min-w-5 text-center cursor-pointer hover:bg-white/20 rounded px-1"
                              title="Click to enter exact bulk quantity"
                            >
                              {qtyInCart}
                            </button>
                            <button
                              onClick={() => addToCart(item)}
                              className="w-7 h-7 flex items-center justify-center hover:bg-white/20 rounded-lg active:scale-90"
                            >
                              <Plus size={14} />
                            </button>
                          </div>
                        ) : (
                          <button
                            onClick={() => addToCart(item)}
                            className="px-3 py-1.5 bg-gray-100 hover:bg-gray-200 text-gray-900 font-extrabold text-xs rounded-xl transition active:scale-95 border border-gray-200"
                          >
                            + ADD
                          </button>
                        )}
                      </div>
                    </div>
                  );
                }))}
              </div>
            </div>

            {/* 4. COOKING INSTRUCTION NOTE */}
            {cartItemCount > 0 && (
              <div className="bg-white p-3 rounded-2xl border border-gray-200 space-y-2">
                <label className="block text-xs font-bold text-gray-700">
                  Kitchen Instructions (Optional):
                </label>
                <div className="flex flex-wrap gap-1.5 mb-2">
                  {["Extra Spicy", "Jain / No Onion", "Extra Butter", "Crispy Well-Done", "Less Oil"].map(tag => (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => setCookingNotes(prev => prev ? `${prev}, ${tag}` : tag)}
                      className="text-[11px] font-medium bg-zinc-100 hover:bg-zinc-200 text-zinc-700 px-2.5 py-1 rounded-md transition"
                    >
                      {tag}
                    </button>
                  ))}
                </div>
                <input
                  type="text"
                  placeholder="e.g. Serve starters first, less salt..."
                  value={cookingNotes}
                  onChange={e => setCookingNotes(e.target.value)}
                  className="w-full text-xs p-2.5 bg-zinc-50 border border-zinc-200 rounded-xl focus:outline-none focus:ring-1 focus:ring-zinc-900"
                />
              </div>
            )}
          </div>

          {/* FIXED BOTTOM ACTION BAR (When items in cart) */}
          {cartItemCount > 0 && (
            <div className="fixed bottom-0 left-0 w-full bg-white border-t border-zinc-200 p-3 px-4 shadow-xl z-50">
              <div className="max-w-4xl mx-auto space-y-2">
                <div className="max-h-24 overflow-y-auto rounded-xl border border-zinc-200 bg-zinc-50 p-2">
                  {cartItems.map(({ item, qty }) => (
                    <div key={item._cartKey || item.id} className="flex items-center justify-between gap-2 py-1.5 text-xs">
                      <span className="font-semibold text-zinc-800 truncate flex-1">{qty}x {item.name}</span>
                      <input
                        type="text"
                        placeholder="Note..."
                        value={item.note || ""}
                        onChange={e => {
                          const note = e.target.value;
                          const key = item._cartKey || String(item.id);
                          setCart(prev => prev[key] ? { ...prev, [key]: { ...prev[key], item: { ...prev[key].item, note } } } : prev);
                        }}
                        className="w-20 px-1.5 py-0.5 bg-amber-50 border border-amber-200 rounded text-[10px] text-zinc-800 focus:outline-none"
                      />
                      <span className="font-mono font-bold text-zinc-700 shrink-0">₹{Math.round(Number(item.price) * qty * 100) / 100}</span>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => removeFromCart(item.id, item.name)}
                          title={`Reduce ${item.name}`}
                          className="w-7 h-7 rounded-lg bg-zinc-200 text-zinc-900 font-black hover:bg-zinc-300"
                        >
                          −
                        </button>
                        <button
                          type="button"
                          onClick={() => addToCart(item)}
                          title={`Add ${item.name}`}
                          className="w-7 h-7 rounded-lg bg-zinc-900 text-white font-black hover:bg-black"
                        >
                          +
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setCart(prev => {
                              const next = { ...prev };
                              delete next[item._cartKey || item.id];
                              return next;
                            });
                          }}
                          title={`Remove ${item.name}`}
                          className="w-7 h-7 rounded-lg bg-red-100 text-red-700 font-black hover:bg-red-200"
                        >
                          ×
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <span className="text-xs text-zinc-500 font-medium block">
                      {cartItemCount} Items Selected
                    </span>
                    <span className="text-xl font-bold font-mono text-zinc-900">
                      ₹{cartSubtotal}
                    </span>
                  </div>

                  <button
                    onClick={handlePunchKOT}
                    className="flex-1 max-w-sm py-3 bg-zinc-900 hover:bg-black active:scale-[0.99] text-white font-semibold text-xs tracking-wide uppercase rounded-xl transition shadow-md flex items-center justify-center gap-2"
                  >
                    <Send size={15} />
                    <span>Dispatch KOT to Kitchen</span>
                    <ChevronRight size={15} />
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* MODAL: SHIFT / TRANSFER TABLE */}
      {isShiftModalOpen && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4 backdrop-blur-sm animate-in fade-in duration-150">
          <div className="bg-white rounded-3xl w-full max-w-sm p-6 space-y-4 shadow-2xl">
            <h3 className="font-bold text-lg text-gray-900 flex items-center gap-2">
              <RotateCcw className="text-blue-600" /> Shift {getCaptainTableLabel(selectedTable || "")}
            </h3>
            <p className="text-xs text-gray-500">
              All active orders from {getCaptainTableLabel(selectedTable || "")} will be moved to the new table.
            </p>

            <div>
              <label className="block text-xs font-bold text-gray-700 mb-1">Select Target Free Table:</label>
              <select
                value={targetShiftTable}
                onChange={e => setTargetShiftTable(e.target.value)}
                className="w-full border border-gray-200 rounded-xl p-2.5 text-sm font-bold focus:ring-2 focus:ring-blue-500 outline-none"
              >
                <option value="">-- Choose Free Table --</option>
                {tablesList.filter(t => t.status === "FREE").map(t => (
                  <option key={t.tableNumber} value={t.tableNumber}>
                    {formatPosTableLabel(t.tableNumber, t.sectionName)} • {t.sectionName} (🟢 Free)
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

      {/* MODAL: BILL REQUEST DISPATCH TO CASHIER DESK */}
      {isBillModalOpen && selectedGroup && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-3 sm:p-4 backdrop-blur-sm animate-in fade-in duration-150">
          <div className="bg-white rounded-3xl w-full max-w-md p-5 sm:p-6 space-y-4 shadow-2xl max-h-[92vh] overflow-y-auto">
            {/* Modal Header */}
            <div className="flex items-start justify-between border-b pb-3">
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="font-black text-lg text-gray-900">
                    {getCaptainTableLabel(selectedTable || "")} Bill Request
                  </h3>
                  {selectedGroup.requestedBill && (
                    <span className="text-[10px] font-extrabold uppercase bg-amber-100 text-amber-800 border border-amber-300 px-2 py-0.5 rounded-full">
                      Cashier Alerted
                    </span>
                  )}
                </div>
                <p className="text-xs text-gray-500 mt-0.5">
                  {selectedGroup.orders.length} KOTs • Captain: {selectedCaptain}
                </p>
              </div>
              <button
                onClick={() => setIsBillModalOpen(false)}
                className="p-1.5 text-gray-400 hover:text-gray-700 rounded-full hover:bg-gray-100"
              >
                <X size={18} />
              </button>
            </div>

            {/* Bill Summary Banner */}
            {(() => {
              const bSub = Math.round(selectedGroup.total || 0);
              const bAc = acAmount(bSub, billing);
              const bGst = Math.round((bSub + bAc) * 0.05);
              const bSc = Math.round(bSub * 0.05);
              const bTotal = bSub + bAc + bGst + bSc;
              return (
                <div className="bg-[#F8F6F0] border border-[#E6E0D2] p-3.5 rounded-2xl flex items-center justify-between">
                  <div>
                    <span className="text-xs text-gray-600 font-bold uppercase tracking-wider">Total Payable (incl. taxes)</span>
                    <div className="text-2xl font-black text-gray-900 font-mono mt-0.5">
                      ₹{bTotal}
                    </div>
                  </div>
                  <div className="text-right text-[11px] text-gray-500">
                    <div>Food Subtotal: ₹{bSub}</div>
                    <div>{bAc > 0 ? `${billing.acLabel}: ₹${bAc} • ` : ''}GST (5%): ₹{bGst} • SC (5%): ₹{bSc}</div>
                    <div className="text-emerald-700 font-bold mt-0.5">Ready for Settlement</div>
                  </div>
                </div>
              );
            })()}

            {/* Items Breakdown Checklist */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-[11px] font-bold text-gray-400 uppercase tracking-wider">
                <span>Items Ordered ({selectedGroup.orders.length} KOTs)</span>
                <span>Amount</span>
              </div>
              <div className="max-h-40 overflow-y-auto space-y-1.5 bg-gray-50 p-2.5 rounded-2xl border border-gray-100">
                {selectedGroup.orders.map((ord: any) => {
                  let items: any[] = [];
                  try {
                    items = typeof ord.items === "string" ? JSON.parse(ord.items) : ord.items;
                  } catch (e) {}
                  return (
                    <div key={ord.id} className="space-y-1">
                      {Array.isArray(items) && items.filter((i: any) => i.id !== "NOTE").map((it: any, idx: number) => (
                        <div key={idx} className="flex justify-between text-xs font-medium text-gray-800">
                          <span>{it.qty}x {it.name}</span>
                          <span className="font-mono font-bold text-gray-900">₹{it.price * it.qty}</span>
                        </div>
                      ))}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Settlement Actions Section */}
            {billSettlementTab === 'upi_qr' ? (
              /* DYNAMIC UPI QR SCAN SUB-VIEW */
              (() => {
                const bSub = Math.round(selectedGroup.total || 0);
                const bAc = acAmount(bSub, billing);
                const bGst = Math.round((bSub + bAc) * 0.05);
                const bSc = Math.round(bSub * 0.05);
                const bTotal = bSub + bAc + bGst + bSc;
                return (
                  <div className="space-y-3.5 text-center">
                    <div className="p-4 bg-white border-2 border-dashed border-blue-300 rounded-2xl flex flex-col items-center">
                      <span className="text-xs font-black text-blue-900 mb-1">
                        Scan UPI QR with Any Mobile App:
                      </span>
                      <img
                        src={payQrImage(pay, bTotal, `Table ${selectedTable} Bill`, 180)}
                        alt="UPI QR Code"
                        className="w-44 h-44 my-2 border p-1 rounded-xl shadow-xs"
                      />
                      <div className="font-mono font-black text-xl text-gray-900">
                        ₹{bTotal}
                      </div>
                      <div className="text-[10px] text-gray-500 mt-1">
                        Google Pay • PhonePe • Paytm • BHIM • UPI
                      </div>
                    </div>

                    <div className="flex gap-2">
                      <button
                        onClick={() => setBillSettlementTab('options')}
                        className="flex-1 py-2.5 bg-gray-100 hover:bg-gray-200 text-gray-700 font-bold rounded-xl text-xs transition"
                      >
                        ← Back
                      </button>
                      <button
                        onClick={() => handleDirectSettle(selectedTable!, 'UPI')}
                        disabled={isSettling}
                        className="flex-2 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl text-xs shadow-md transition disabled:opacity-50 flex items-center justify-center gap-1.5"
                      >
                        <CheckCircle2 size={15} />
                        <span>Confirm UPI Paid & Free Table</span>
                      </button>
                    </div>
                  </div>
                );
              })()
            ) : (
              <div className="space-y-3 pt-1">
                {/* OPTION 1: CASHIER DESK COORDINATION (Standard Fine-Dine) */}
                {selectedGroup.requestedBill ? (
                  <div className="border border-amber-300 bg-amber-50 rounded-2xl p-4 space-y-3">
                    <div className="flex items-start gap-3">
                      <div className="w-8 h-8 rounded-xl bg-amber-500 text-white flex items-center justify-center shrink-0 mt-0.5">
                        <Bell size={18} className="animate-bounce" />
                      </div>
                      <div className="space-y-1">
                        <h4 className="text-sm font-black text-amber-950">
                          Cashier Desk Alerted
                        </h4>
                        <p className="text-xs text-amber-900/80 leading-relaxed">
                          The billing counter has been notified. The cashier is printing the official GST invoice slip. Please collect the printed bill booklet from the counter and present it to the guest.
                        </p>
                      </div>
                    </div>
                    <button
                      onClick={() => handleAlertCashier(selectedTable!)}
                      className="w-full py-2.5 px-3 bg-amber-500 hover:bg-amber-600 active:scale-[0.99] text-white text-xs font-bold rounded-xl shadow-xs flex items-center justify-center gap-1.5 transition"
                    >
                      <Bell size={14} />
                      <span>Re-send Alert Chime to Cashier</span>
                    </button>
                  </div>
                ) : (
                  <div className="border border-gray-200 bg-white rounded-2xl p-4 space-y-3 shadow-xs">
                    <div className="flex items-start gap-3">
                      <div className="w-8 h-8 rounded-xl bg-zinc-900 text-white flex items-center justify-center shrink-0 mt-0.5">
                        <Receipt size={18} />
                      </div>
                      <div className="space-y-1">
                        <h4 className="text-sm font-black text-gray-900">
                          Option 1: Request Printed Bill Slip
                        </h4>
                        <p className="text-xs text-gray-600 leading-relaxed">
                          Notify the cashier counter to generate and print the official thermal bill slip for {getCaptainTableLabel(selectedTable || "")}.
                        </p>
                      </div>
                    </div>
                    <button
                      onClick={() => handleAlertCashier(selectedTable!)}
                      className="w-full py-3 px-3 bg-zinc-900 hover:bg-black active:scale-[0.99] text-white text-xs font-bold uppercase tracking-wider rounded-xl shadow-md flex items-center justify-center gap-2 transition"
                    >
                      <Bell size={15} />
                      <span>Send Bill Request to Cashier</span>
                    </button>
                  </div>
                )}

                {/* Payment is collected only at the cashier counter against the printed bill (no settle from the captain app) */}

                <button
                  onClick={() => setIsBillModalOpen(false)}
                  className="w-full py-2.5 bg-gray-100 hover:bg-gray-200 text-gray-700 font-bold rounded-xl text-xs transition"
                >
                  Close Window
                </button>
              </div>
            )}
          </div>
        </div>
      )}
      </div>
    </StationSecurityGuard>
  );
}
