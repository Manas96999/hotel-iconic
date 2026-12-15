"use client"
import { BRAND } from "@/lib/brand";
import KitchenAlerts from "@/components/common/KitchenAlerts";
import { reconcile, setPendingStatus, clearPending } from "@/lib/pendingOps";
import React, { useEffect, useState, useRef } from "react";
import { Bell, Clock, CheckCircle, Printer, ChefHat, ArrowLeft, Lock, Settings } from "lucide-react";
import { useLive } from "@/lib/useLive";
import StationSecurityGuard, { lockCurrentStation } from "@/components/common/StationSecurityGuard";
import PrinterSettingsModal from "@/components/common/PrinterSettingsModal";
import { dispatchKitchenKotPrint, hasPosKotIntent, shouldRetryKotPrint } from "@/lib/printerService";

function escapeHtml(str: any): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

type Order = {
  id: number;
  order_number: string;
  table_number: string;
  status: 'received' | 'preparing' | 'ready' | 'served' | 'rejected' | 'archived';
  items: string; // JSON string
  total_amount: number;
  created_at: string;
};

export default function KitchenDashboard() {
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeMobileColumn, setActiveMobileColumn] = useState<'received' | 'preparing' | 'ready' | 'served'>('received');
  
  // Default to ON for live commercial restaurant operations
  const [audioEnabled, setAudioEnabled] = useState(true);
  const audioEnabledRef = useRef(true);
  const [autoPrintKOT, setAutoPrintKOT] = useState(true);
  const autoPrintKOTRef = useRef(true);
  const [isOnline, setIsOnline] = useState(true);
  const [isPrinterModalOpen, setIsPrinterModalOpen] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    // Read persisted kitchen staff preferences
    const savedAudio = typeof window !== 'undefined' ? localStorage.getItem('wb_kitchen_audio') : null;
    const savedPrint = typeof window !== 'undefined' ? localStorage.getItem('wb_kitchen_auto_kot') : null;

    if (savedAudio !== null) {
      setAudioEnabled(savedAudio === 'true');
    }
    if (savedPrint !== null) {
      setAutoPrintKOT(savedPrint === 'true');
    }
  }, []);

  useEffect(() => {
    autoPrintKOTRef.current = autoPrintKOT;
  }, [autoPrintKOT]);

  useEffect(() => {
    audioEnabledRef.current = audioEnabled;
  }, [audioEnabled]);

  useEffect(() => {
    audioRef.current = new Audio("https://actions.google.com/sounds/v1/alarms/digital_watch_alarm_long.ogg");

    // Auto-unlock audio context on first screen touch/click
    const unlockAudio = () => {
      if (audioRef.current && audioEnabledRef.current) {
        audioRef.current.play().then(() => {
          audioRef.current?.pause();
          if (audioRef.current) audioRef.current.currentTime = 0;
        }).catch(() => {});
      }
      window.removeEventListener('click', unlockAudio);
      window.removeEventListener('touchstart', unlockAudio);
    };

    window.addEventListener('click', unlockAudio);
    window.addEventListener('touchstart', unlockAudio);
    return () => {
      window.removeEventListener('click', unlockAudio);
      window.removeEventListener('touchstart', unlockAudio);
    };
  }, []);

  const printKOT = (order: Order) => {
    let items: any[] = [];
    try {
      items = typeof order.items === 'string' ? JSON.parse(order.items) : order.items;
    } catch (e) {}
    if (!Array.isArray(items)) items = [];

    const notes = items.find((i: any) => i.id === 'NOTE')?.name || '';
    const foodItems = items
      .filter((i: any) => i && i.id !== 'NOTE' && i.id !== 'SETTLEMENT_INFO' && i.id !== 'PAYMENT_METHOD' && i.id !== 'CUSTOMER_INFO')
      .map((i: any) => ({
        name: String(i.name || 'Dish'),
        qty: Number(i.qty || 1),
        price: Number(i.price || 0),
        note: i.note ? String(i.note).trim() : undefined,
      }));

    dispatchKitchenKotPrint(
      {
        orderNumber: order.order_number || order.id,
        tableNumber: order.table_number,
        items: foodItems,
        notes,
        timestamp: order.created_at,
        returnPath: '/kitchen',
      },
      "kot",
      order.id,
    );
  };

  const knownOrderIdsRef = React.useRef<Set<string> | null>(null);

  const announceNewOrder = (newOrder: Order) => {
    // Auto-print KOT only to the configured Kitchen Printer
    if (autoPrintKOTRef.current) {
      try {
        printKOT(newOrder);
      } catch (err) {
        console.error("Auto KOT print error:", err);
      }
    }
    if (audioEnabledRef.current) {
      try {
        let itemsArray: any[] = [];
        try { 
          itemsArray = typeof newOrder.items === 'string' 
            ? JSON.parse(newOrder.items) 
            : newOrder.items;
        } catch(e) {}
        
        if (!Array.isArray(itemsArray)) itemsArray = [];

        const dishCounts = itemsArray
          .filter((i:any) => i && i.id !== 'NOTE')
          .map((i:any) => `${i.qty || 1} ${i.name || 'Dish'}`)
          .join(", ");
          
        const tableNameMatch = String(newOrder.table_number || '').match(/^(Swiggy|Zomato|Takeaway)/i);
        const tableNameStr = tableNameMatch ? newOrder.table_number : `Table ${newOrder.table_number || ''}`;
        
        const textToSpeak = `New order. ${tableNameStr}. ${dishCounts}.`;
        
        // Clear any stuck speech safely
        if (typeof window !== 'undefined' && 'speechSynthesis' in window && window.speechSynthesis) {
          window.speechSynthesis.cancel();
          
          const utterance = new SpeechSynthesisUtterance(textToSpeak);
          utterance.volume = 1.0; // Max Volume
          utterance.rate = 0.9; 
          utterance.pitch = 1.2;
          
          const voices = window.speechSynthesis.getVoices();
          if (voices && voices.length > 0) {
            const femaleVoices = voices.filter(v => 
              v.name.toLowerCase().includes('female') || 
              v.name.includes('Zira') || 
              v.name.includes('Samantha') || 
              v.name.includes('Google UK English Female') || 
              v.name.includes('Google US English') ||
              v.name.includes('Rishi') === false
            );
            
            const indianFemale = femaleVoices.find(v => v.lang.includes('en-IN') || v.lang.includes('hi-IN'));
            
            if (indianFemale) {
              utterance.voice = indianFemale;
            } else if (femaleVoices.length > 0) {
              utterance.voice = femaleVoices[0];
            } else {
              const fallback = voices.find(v => v.lang.includes('en-IN') || v.lang.includes('hi-IN'));
              if (fallback) utterance.voice = fallback;
            }
          }

          if (audioRef.current) {
            audioRef.current.volume = 1.0;
            audioRef.current.play().then(() => {
              setTimeout(() => {
                if (window.speechSynthesis) window.speechSynthesis.speak(utterance);
              }, 1200);
            }).catch(() => {
              if (window.speechSynthesis) window.speechSynthesis.speak(utterance);
            });
          } else {
            window.speechSynthesis.speak(utterance);
          }
        } else if (audioRef.current) {
          audioRef.current.volume = 1.0;
          audioRef.current.play().catch(() => {});
        }
      } catch (err) {
        console.error("Speech error", err);
        if (audioRef.current) {
          audioRef.current.volume = 1.0;
          audioRef.current.play().catch(()=>{});
        }
      }
    }
  };

  const fetchOrders = async () => {
    try {
      const res = await fetch(`/api/orders?status=received,pending,preparing,ready,served&limit=300&from=${encodeURIComponent(new Date(Date.now() - 12 * 3600 * 1000).toISOString())}`, { cache: 'no-store' });
      if (res.ok) {
        const json = await res.json();
        if (json.success && Array.isArray(json.orders)) {
          const uniqueOrders: Order[] = json.orders;

          // New-order detection (replaces the old realtime INSERT listener):
          // anything unseen since the previous poll triggers KOT print + voice/chime.
          // First poll after page load only seeds the set (no spam for existing tickets).
          const nowIds = new Set<string>(uniqueOrders.map(o => String(o.id)));
          if (knownOrderIdsRef.current) {
            for (const o of [...uniqueOrders].reverse()) {
              if (!knownOrderIdsRef.current.has(String(o.id)) && o.status === 'received') {
                if (hasPosKotIntent((o as any).client_key)) continue;
                try { announceNewOrder(o); } catch (err) { console.error('announceNewOrder error', err); }
              }
            }
          }
          for (const order of uniqueOrders) {
            if (order.status === 'received' && shouldRetryKotPrint(order.id) && !hasPosKotIntent((order as any).client_key)) {
              printKOT(order);
            }
          }
          knownOrderIdsRef.current = nowIds;

          const hidden = loadCleared();
          setOrders(reconcile(uniqueOrders).filter(o => !(o.status === 'served' && hidden.has(String(o.id)))));
          setIsOnline(true);
          return;
        }
      }
      // Server reachable but failed (e.g. 503): keep showing the last known orders.
    } catch (e) {
      console.error("fetchOrders error:", e);
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        setIsOnline(false);
      }
    } finally {
      setLoading(false);
    }
  };

  // New orders appear instantly (server pings every screen); polling is only a safety net
  useLive((kind) => { if (kind !== 'alerts') fetchOrders(); });

  useEffect(() => {
    if (typeof navigator !== 'undefined') {
      setIsOnline(navigator.onLine);
    }
    fetchOrders();

    // 3-second high-speed polling for commercial kitchen operations
    const interval = setInterval(() => { if (!document.hidden) fetchOrders(); }, 8000);
    const handleVisibility = () => {
      if (document.visibilityState === "visible") fetchOrders();
    };
    
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    
    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [audioEnabled]);

  const updateStatus = async (id: number, newStatus: string) => {
    let reason: string | undefined;
    if (newStatus === 'rejected') {
      const r = typeof window !== 'undefined' ? window.prompt('Reason for rejecting this order? (e.g. item out of stock, duplicate, customer cancelled)') : null;
      if (!r || r.trim().length < 2) return;
      reason = r.trim();
    }
    // Optimistic Update
    setPendingStatus(id, newStatus);
    setOrders(prev => prev.map(o => o.id === id ? { ...o, status: newStatus as any } : o));

    try {
      const staffPin = typeof window !== 'undefined' ? (sessionStorage.getItem("wb_station_pin") || '1234') : '1234';
      const res = await fetch('/api/orders/update', {
        method: 'POST',
        headers: { 
          'Content-Type': 'application/json',
          'x-staff-pin': staffPin
        },
        body: JSON.stringify({ orderIds: [id], status: newStatus, reason })
      });
      const data = await res.json();
      if (!data.success) {
        console.warn("Status update warning:", data.message);
        clearPending([id]);
        fetchOrders();
      }
    } catch (error) {
      console.error("Error updating status:", error);
      clearPending([id]);
      fetchOrders();
    }
  };

  // "Clear" only tidies THIS kitchen screen. The order stays 'served' in the database so the table
  // remains open on POS / captain / cashier until it is actually billed and paid.
  const CLEARED_KEY = 'wb_kitchen_cleared';
  const loadCleared = (): Set<string> => {
    try { return new Set<string>(JSON.parse(localStorage.getItem(CLEARED_KEY) || '[]')); } catch { return new Set<string>(); }
  };
  const clearServed = (ordersToClear: Order[]) => {
    const cleared = loadCleared();
    ordersToClear.forEach(o => cleared.add(String(o.id)));
    try { localStorage.setItem(CLEARED_KEY, JSON.stringify(Array.from(cleared).slice(-500))); } catch {}
    const ids = new Set(ordersToClear.map(o => String(o.id)));
    setOrders(prev => prev.filter(o => !ids.has(String(o.id))));
  };

  const getTimeElapsed = (createdAt: string) => {
    const diff = Math.floor((Date.now() - new Date(createdAt).getTime()) / 60000);
    return diff < 1 ? "Just now" : `${diff}m ago`;
  };

  const columns = ["received", "preparing", "ready", "served"] as const;

  return (
    <StationSecurityGuard stationName="Kitchen Display (KDS)" stationRole="Head Chef & Kitchen Crew">
      <div className="min-h-screen bg-gray-100 p-3 pt-3 sm:p-6 sm:pt-6 font-sans relative">
      
      {!isOnline && (
        <div className="fixed top-0 left-0 right-0 bg-red-600 text-white text-center py-2 font-bold z-50 shadow-md">
          Connection lost. Retrying... (Check your internet)
        </div>
      )}

      <KitchenAlerts />
      {/* DEDICATED KITCHEN DISPLAY TOP BAR */}
      <header className="mb-4 sm:mb-6 bg-[#1E1B16] text-white p-3.5 sm:p-5 rounded-2xl sm:rounded-3xl shadow-xl border border-white/10 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 sm:w-12 sm:h-12 rounded-xl bg-amber-500/20 border border-amber-500/30 flex items-center justify-center text-amber-400 shrink-0">
            <ChefHat size={24} />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-lg sm:text-2xl font-black text-white tracking-tight">Kitchen Display (KDS)</h1>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 font-mono text-[11px] font-bold">
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse"></span>
                LIVE
              </span>
            </div>
            <p className="text-xs text-amber-200/70 font-medium">{BRAND.name} • Chef Station</p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {/* Auto Print KOT Toggle */}
          <button
            onClick={() => {
              const next = !autoPrintKOT;
              setAutoPrintKOT(next);
              if (typeof window !== 'undefined') localStorage.setItem('wb_kitchen_auto_kot', String(next));
            }}
            className={`flex items-center gap-1.5 sm:gap-2 rounded-xl px-3.5 py-2 sm:px-4 sm:py-2.5 text-xs sm:text-sm font-bold transition shadow-sm ${
              autoPrintKOT
                ? "bg-amber-600 hover:bg-amber-500 text-white shadow-[0_0_15px_rgba(217,119,6,0.4)] ring-2 ring-amber-400"
                : "bg-white/10 text-gray-400 border border-white/10 hover:bg-white/20"
            }`}
            title="Automatically trigger print dialog whenever a new KOT lands"
          >
            <Printer size={16} />
            <span>{autoPrintKOT ? "Auto-KOT: ON" : "Auto-KOT: OFF"}</span>
          </button>

          {/* Voice Announcement / Sound Toggle */}
          <button
            onClick={() => {
              const next = !audioEnabled;
              setAudioEnabled(next);
              if (typeof window !== 'undefined') localStorage.setItem('wb_kitchen_audio', String(next));
              if (next && audioRef.current) {
                audioRef.current.play().then(() => audioRef.current?.pause()).catch(() => {});
              }
            }}
            className={`flex items-center gap-1.5 sm:gap-2 rounded-xl px-3.5 py-2 sm:px-4 sm:py-2.5 text-xs sm:text-sm font-bold text-white transition ${
              audioEnabled 
                ? "bg-emerald-600 hover:bg-emerald-500 shadow-[0_0_15px_rgba(16,185,129,0.4)] ring-2 ring-emerald-400" 
                : "bg-red-500/30 text-red-300 border border-red-500/40"
            }`}
            title="Voice speech and alert chime on new orders"
          >
            <Bell size={16} />
            <span>{audioEnabled ? "Voice Alerts: ON" : "Muted"}</span>
          </button>

          {/* Printer Settings */}
          <button
            onClick={() => setIsPrinterModalOpen(true)}
            className="p-2 sm:px-3 sm:py-2.5 bg-white/10 hover:bg-white/20 text-amber-300 rounded-xl text-xs font-bold transition border border-white/10 flex items-center gap-1.5"
            title="Configure Kitchen & Billing Counter Printers"
          >
            <Settings size={14} />
            <span className="hidden sm:inline">Printers</span>
          </button>

          {/* Lock KDS Terminal */}
          <button
            onClick={() => lockCurrentStation()}
            className="p-2 sm:px-3 sm:py-2.5 bg-red-500/20 hover:bg-red-500/30 text-red-300 rounded-xl text-xs font-bold transition border border-red-500/30 flex items-center gap-1.5 active:scale-95"
            title="Lock Kitchen screen immediately"
          >
            <Lock size={14} />
            <span className="hidden sm:inline">Lock</span>
          </button>

          {/* Back to POS Counter */}
          <a
            href="/pos"
            className="p-2 sm:px-3 sm:py-2.5 bg-white/10 hover:bg-white/20 text-gray-300 hover:text-white rounded-xl text-xs font-bold transition border border-white/10 flex items-center gap-1.5"
            title="Go to POS Billing Counter"
          >
            <ArrowLeft size={14} />
            <span className="hidden sm:inline">POS Counter</span>
          </a>
        </div>
      </header>

      {/* MOBILE STATUS SWITCHER TABS (< 768px) */}
      <div className="md:hidden flex p-1 bg-gray-200/90 rounded-2xl mb-4 overflow-x-auto shadow-inner text-xs font-bold gap-1">
        {columns.map((st) => {
          const count = orders.filter(o => o.status === st).length;
          return (
            <button
              key={st}
              onClick={() => setActiveMobileColumn(st)}
              className={`flex-1 min-w-[75px] py-2 px-2 rounded-xl text-center capitalize transition flex flex-col items-center gap-0.5 ${
                activeMobileColumn === st
                  ? 'bg-white text-gray-900 shadow-xs font-black'
                  : 'text-gray-600'
              }`}
            >
              <span className="text-[11px] truncate">{st}</span>
              <span className="text-[10px] px-1.5 rounded-full bg-gray-300/80 font-mono">{count}</span>
            </button>
          );
        })}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-6">
        {columns.map((status) => {
          const colOrders = orders
            .filter((o) => o.status === status)
            // Ensure no duplicate cards appear in column
            .filter((order, idx, arr) => 
              idx === arr.findIndex(o => o.id === order.id || (o.order_number && o.order_number === order.order_number))
            )
            .sort((a, b) => {
              if (status === "served") return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
              return new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
            });

          return (
            <div key={status} className={`flex-col gap-3 rounded-2xl bg-gray-200/60 p-3 sm:p-4 ${activeMobileColumn === status ? 'flex' : 'hidden md:flex'}`}>
              <div className="flex items-center justify-between">
                <h2 className="text-lg font-bold capitalize text-gray-700">{status}</h2>
                <div className="flex items-center gap-2">
                  <span className="rounded-full bg-gray-300 px-3 py-1 text-sm font-semibold text-gray-800">
                    {colOrders.length}
                  </span>
                  {status === "served" && colOrders.length > 0 && (
                    <button 
                      onClick={() => clearServed(colOrders)}
                      className="text-xs bg-red-100 text-red-600 px-2 py-1 rounded-md font-bold hover:bg-red-200"
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>

              <div className="flex flex-col gap-4">
                {colOrders.map((order) => {
                  let items: any[] = [];
                  try {
                    items = typeof order.items === 'string' ? JSON.parse(order.items) : order.items;
                  } catch (e) {}
                  if (!Array.isArray(items)) items = [];

                  return (
                    <div
                      key={order.id}
                      className="rounded-xl border border-gray-100 bg-white p-4 shadow-sm transition hover:shadow-md"
                    >
                      <div className="mb-3 flex items-start justify-between border-b border-gray-100 pb-3">
                        <div className="space-y-1">
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-xs font-black px-2 py-0.5 rounded bg-zinc-900 text-amber-400">
                              KOT #{order.order_number || order.id}
                            </span>
                            <button
                              onClick={() => printKOT(order)}
                              className="flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded bg-amber-50 text-amber-900 border border-amber-300 hover:bg-amber-100 active:scale-95 transition"
                              title="Print 80mm Physical Kitchen Ticket"
                            >
                              <Printer size={12} />
                              <span>Print KOT</span>
                            </button>
                          </div>
                          <div className="font-black text-gray-900 text-xl tracking-tight">
                            {order.table_number?.match(/^(Swiggy|Zomato|Takeaway)/i) ? (
                              <div className="flex items-center gap-1.5 flex-wrap mt-0.5">
                                {order.table_number.toLowerCase().includes("swiggy") && (
                                  <span className="bg-[#FC8019] text-white text-[11px] px-2 py-0.5 rounded font-black tracking-wider">SWIGGY</span>
                                )}
                                {order.table_number.toLowerCase().includes("zomato") && (
                                  <span className="bg-[#E23744] text-white text-[11px] px-2 py-0.5 rounded font-black tracking-wider">ZOMATO</span>
                                )}
                                {order.table_number.toLowerCase().includes("takeaway") && (
                                  <span className="bg-amber-600 text-white text-[11px] px-2 py-0.5 rounded font-black tracking-wider">PARCEL</span>
                                )}
                                <span>{order.table_number}</span>
                              </div>
                            ) : (
                              `Table ${order.table_number}`
                            )}
                          </div>
                        </div>
                        <div className="flex items-center text-xs text-gray-500 font-semibold bg-gray-50 px-2 py-1 rounded-md">
                          <Clock size={12} className="mr-1 text-gray-400" />
                          {getTimeElapsed(order.created_at)}
                        </div>
                      </div>

                      <div className="mb-4 space-y-2">
                        {items.map((item: any, idx: number) => (
                          <div key={idx} className={`flex justify-between text-base ${item.id === 'NOTE' ? 'text-orange-600 font-bold bg-orange-50 p-2 rounded-md mt-2' : ''}`}>
                            <span className="font-medium text-gray-700">{item.name}</span>
                            {item.id !== 'NOTE' && <span className="font-bold text-gray-900">x{item.qty}</span>}
                          </div>
                        ))}
                      </div>

                      <div className="mt-auto pt-3 flex gap-2">
                        {status === "received" && (
                          <>
                            <button
                              onClick={() => updateStatus(order.id, "rejected")}
                              className="w-1/3 rounded-xl bg-red-100 py-4 text-sm font-bold text-red-600 hover:bg-red-200 active:scale-95 transition"
                            >
                              Reject
                            </button>
                            <button
                              onClick={() => updateStatus(order.id, "preparing")}
                              className="w-2/3 rounded-xl bg-blue-600 py-4 text-lg font-bold text-white hover:bg-blue-700 active:scale-95 transition"
                            >
                              Cook
                            </button>
                          </>
                        )}
                        {status === "preparing" && (
                          <button
                            onClick={() => updateStatus(order.id, "ready")}
                            className="w-full rounded-xl bg-orange-500 py-4 text-lg font-bold text-white hover:bg-orange-600 active:scale-95 transition"
                          >
                            Mark Ready
                          </button>
                        )}
                        {status === "ready" && (
                          <button
                            onClick={() => updateStatus(order.id, "served")}
                            className="w-full rounded-xl bg-green-600 py-4 text-lg font-bold text-white hover:bg-green-700 active:scale-95 transition"
                          >
                            Serve
                          </button>
                        )}
                        {status === "served" && (
                          <div className="flex w-full items-center justify-center gap-2 rounded-xl bg-gray-100 py-4 text-lg font-bold text-gray-500">
                            <CheckCircle size={20} /> Served
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
      <PrinterSettingsModal
        isOpen={isPrinterModalOpen}
        onClose={() => setIsPrinterModalOpen(false)}
      />
      </div>
    </StationSecurityGuard>
  );
}
