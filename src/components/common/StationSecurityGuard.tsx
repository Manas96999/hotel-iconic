"use client";
import Link from "next/link";

import React, { useState, useEffect, useCallback } from "react";
import { Lock, ArrowLeft } from "lucide-react";
import toast from "react-hot-toast";
import PinLogin, { staffLoginRequest, type PinResult } from "@/components/common/PinLogin";

const OFFLINE_PIN_HASH_KEY = "wb_pos_offline_pin_hash";

async function sha256Hex(input: string): Promise<string | null> {
  try {
    if (typeof crypto === "undefined" || !crypto.subtle) return null;
    const data = new TextEncoder().encode(`wb_offline_pin:${input.trim()}`);
    const digest = await crypto.subtle.digest("SHA-256", data);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  } catch {
    return null;
  }
}

export function lockCurrentStation() {
  if (typeof window !== "undefined") {
    sessionStorage.removeItem("wb_station_unlocked");
    window.dispatchEvent(new Event("wb_lock_station"));
  }
}

export function isCurrentStationUnlocked(): boolean {
  if (typeof window === "undefined") return false;
  return sessionStorage.getItem("wb_station_unlocked") === "true";
}

interface StationSecurityGuardProps {
  stationName: string;
  stationRole: string;
  children: React.ReactNode;
  lockOnly?: boolean;
}

export default function StationSecurityGuard({
  stationName,
  stationRole,
  children,
  lockOnly = false,
}: StationSecurityGuardProps) {
  const [isUnlocked, setIsUnlocked] = useState<boolean>(false);
  const [mounted, setMounted] = useState<boolean>(false);

  const handleLock = useCallback(() => {
    if (typeof window !== "undefined") {
      sessionStorage.removeItem("wb_station_unlocked");
      sessionStorage.removeItem("wb_station_pin");
    }
    setIsUnlocked(false);
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- client-only hydration check (sessionStorage)
    setMounted(true);
    if (typeof window !== "undefined") {
      if (sessionStorage.getItem("wb_station_unlocked") === "true") {
        setIsUnlocked(true);
      }
    }

    const onLockEvent = () => handleLock();
    window.addEventListener("wb_lock_station", onLockEvent);
    return () => window.removeEventListener("wb_lock_station", onLockEvent);
  }, [handleLock]);

  const handleSubmit = useCallback(async (code: string): Promise<PinResult> => {
    const station: "pos" | "captain" | "staff" = /pos|cashier/i.test(stationName)
      ? "pos"
      : /captain/i.test(stationName)
        ? "captain"
        : "staff";
    const result = await staffLoginRequest(code, station);
    if (result.ok) {
      sessionStorage.setItem("wb_station_unlocked", "true");
      if (station === "pos") {
        const hash = await sha256Hex(code);
        if (hash) {
          try { localStorage.setItem(OFFLINE_PIN_HASH_KEY, hash); } catch {}
        }
      }
      setTimeout(() => {
        setIsUnlocked(true);
        toast.success(`${stationName} unlocked`, { icon: "🔓" });
      }, 450); // let the green "Unlocked" state show first
      return result;
    }

    // Offline PIN fallback for POS when connection is unavailable
    const isOffline =
      typeof navigator !== "undefined" &&
      (!navigator.onLine || (result.error || "").toLowerCase().includes("no connection"));
    if (station === "pos" && isOffline) {
      try {
        const savedHash = localStorage.getItem(OFFLINE_PIN_HASH_KEY);
        const inputHash = await sha256Hex(code);
        if (savedHash && inputHash && savedHash === inputHash) {
          sessionStorage.setItem("wb_station_unlocked", "true");
          setTimeout(() => {
            setIsUnlocked(true);
            toast.success(`${stationName} unlocked (Offline Mode)`, { icon: "📶" });
          }, 450);
          return { ok: true };
        }
      } catch {}
    }

    return result;
  }, [stationName]);

  if (!mounted) {
    return (
      <div className="min-h-screen bg-[#14120E] flex items-center justify-center">
        <div className="w-8 h-8 border-2 border-amber-500 border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  if (isUnlocked) {
    return <>{children}</>;
  }

  // Full-screen high-security Station Lock Screen
  return (
    <div className="fixed inset-0 z-50 bg-[#14120E] text-white flex flex-col justify-between items-center p-4 selection:bg-[#A18D6D] selection:text-white overflow-y-auto">
      
      {/* Top Header */}
      <div className="w-full max-w-sm flex items-center justify-between pt-2">
        <Link
          href="/staff"
          className="text-xs font-semibold text-gray-400 hover:text-white flex items-center gap-1.5 transition py-1 px-2.5 rounded-lg bg-white/5 border border-white/10"
        >
          <ArrowLeft size={14} />
          <span>Staff Hub</span>
        </Link>

        <div className="flex items-center gap-1.5 text-[11px] text-amber-400 font-bold bg-amber-500/10 px-2.5 py-1 rounded-full border border-amber-500/20">
          <Lock size={12} />
          <span>Station Locked</span>
        </div>
      </div>

      {/* Main Lock Card */}
      <div className="my-auto flex w-full justify-center py-4">
        <PinLogin
          badge={stationName}
          caption={`For ${stationRole}`}
          onSubmit={handleSubmit}
        />
      </div>

      {/* Footer info */}
      <div className="text-center py-2 text-[11px] text-gray-500">
        <span>Ask the owner for the Staff PIN</span>
        <span className="mx-2">•</span>
        <Link href="/" className="hover:text-gray-300 underline">Guest Site</Link>
      </div>

    </div>
  );
}
