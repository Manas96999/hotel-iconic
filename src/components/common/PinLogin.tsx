"use client";

// Shared staff unlock UI (used by /staff/login and the station lock screen on kitchen / POS / captain).
// Touch-first PIN pad with auto-submit, shake + vibration on a wrong PIN, lockout countdown,
// hardware-keyboard support, and an optional "use password instead" mode.

import { BRAND } from "@/lib/brand";
import React, { useCallback, useEffect, useState } from "react";
import { AlertCircle, Check, Crown, Delete, Eye, EyeOff, Loader2, Lock, ShieldCheck, TimerReset } from "lucide-react";

export type PinResult = { ok: boolean; error?: string; retryAfterSeconds?: number };

/** Calls the staff login API and normalises the response for the PIN pad. */
export async function staffLoginRequest(code: string, station?: "pos" | "captain" | "staff"): Promise<PinResult> {
  try {
    const res = await fetch("/api/auth/staff-login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pin: code, station }),
    });
    let data: { success?: boolean; error?: string } = {};
    try { data = await res.json(); } catch { /* non-JSON error page */ }
    if (res.ok && data.success) return { ok: true };
    if (res.status === 429) {
      const retry = parseInt(res.headers.get("Retry-After") || "900", 10);
      return { ok: false, error: "Too many wrong attempts.", retryAfterSeconds: Number.isFinite(retry) ? retry : 900 };
    }
    return { ok: false, error: data.error || "Wrong PIN. Please try again." };
  } catch {
    return { ok: false, error: "No connection. Check the internet and try again." };
  }
}

interface PinLoginProps {
  badge: string;                 // e.g. "Kitchen Display" or "Staff Workstation Access"
  caption?: string;              // small line under the badge
  onSubmit: (code: string) => Promise<PinResult>;
  allowPassword?: boolean;       // show "Use password instead"
  footer?: React.ReactNode;
}

const PIN_LENGTH = 4;

function vibrate(pattern: number | number[]) {
  try { if (typeof navigator !== "undefined" && navigator.vibrate) navigator.vibrate(pattern); } catch { /* unsupported */ }
}

export default function PinLogin({ badge, caption, onSubmit, allowPassword = true, footer }: PinLoginProps) {
  const [mode, setMode] = useState<"pin" | "password">("pin");
  const [pin, setPin] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [status, setStatus] = useState<"idle" | "loading" | "error" | "success">("idle");
  const [message, setMessage] = useState("");
  const [shakeKey, setShakeKey] = useState(0);
  const [lockedUntil, setLockedUntil] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const locked = lockedUntil !== null && now < lockedUntil;
  const busy = status === "loading" || status === "success";

  // Lockout countdown
  useEffect(() => {
    if (lockedUntil === null) return;
    const id = setInterval(() => {
      const t = Date.now();
      setNow(t);
      if (t >= lockedUntil) {
        setLockedUntil(null);
        setStatus("idle");
        setMessage("");
      }
    }, 500);
    return () => clearInterval(id);
  }, [lockedUntil]);

  const submit = useCallback(async (code: string) => {
    if (!code || busy || locked) return;
    setStatus("loading");
    setMessage("");
    const result = await onSubmit(code);
    if (result.ok) {
      setStatus("success");
      vibrate(20);
      return;
    }
    setStatus("error");
    setMessage(result.error || "Wrong PIN. Please try again.");
    setShakeKey((k) => k + 1);
    setPin("");
    setPassword("");
    vibrate([70, 50, 70]);
    if (result.retryAfterSeconds) {
      const until = Date.now() + result.retryAfterSeconds * 1000;
      setNow(Date.now());
      setLockedUntil(until);
    }
  }, [busy, locked, onSubmit]);

  const pressDigit = useCallback((d: string) => {
    if (busy || locked || mode !== "pin") return;
    vibrate(8);
    setMessage("");
    if (status === "error") setStatus("idle");
    setPin((prev) => {
      if (prev.length >= PIN_LENGTH) return prev;
      const next = prev + d;
      if (next.length === PIN_LENGTH) setTimeout(() => submit(next), 120); // let the 4th dot fill first
      return next;
    });
  }, [busy, locked, mode, status, submit]);

  const backspace = useCallback(() => {
    if (busy || locked) return;
    vibrate(8);
    setMessage("");
    setPin((p) => p.slice(0, -1));
  }, [busy, locked]);

  const clearAll = useCallback(() => {
    if (busy) return;
    setMessage("");
    setPin("");
    if (status === "error") setStatus("idle");
  }, [busy, status]);

  // Hardware keyboard (desktop / tablet keyboards)
  useEffect(() => {
    if (mode !== "pin") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key >= "0" && e.key <= "9") pressDigit(e.key);
      else if (e.key === "Backspace") backspace();
      else if (e.key === "Escape") clearAll();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mode, pressDigit, backspace, clearAll]);

  const remaining = locked && lockedUntil ? Math.max(0, Math.ceil((lockedUntil - now) / 1000)) : 0;
  const mm = String(Math.floor(remaining / 60)).padStart(2, "0");
  const ss = String(remaining % 60).padStart(2, "0");

  const dotClass = (filled: boolean) => {
    if (status === "success") return "bg-emerald-400 border-emerald-300 scale-110 shadow-[0_0_14px_rgba(52,211,153,0.7)]";
    if (status === "error") return "bg-red-500/80 border-red-400";
    if (filled) return "bg-amber-400 border-amber-300 scale-110 shadow-[0_0_14px_rgba(251,191,36,0.55)]";
    return "bg-white/5 border-white/25";
  };

  const keyBase =
    "h-16 sm:h-[68px] rounded-2xl text-2xl font-semibold text-white select-none touch-manipulation " +
    "bg-white/[0.06] hover:bg-white/[0.12] active:bg-amber-400/25 active:scale-[0.94] " +
    "border border-white/[0.07] transition-all duration-100 disabled:opacity-40 disabled:active:scale-100";

  return (
    <div className="w-full max-w-sm rounded-[28px] border border-white/10 bg-gradient-to-b from-[#221E17] to-[#17140F] p-6 sm:p-8 shadow-[0_30px_80px_-20px_rgba(0,0,0,0.8)]">
      {/* Branding */}
      <div className="text-center">
        <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl border border-amber-300/30 bg-gradient-to-br from-[#B79F78] to-[#6F624E] shadow-[0_10px_30px_-8px_rgba(183,159,120,0.6)]">
          <Crown size={30} className="text-amber-100" />
        </div>
        <h1 className="mt-4 font-serif text-2xl font-bold tracking-tight text-white">{BRAND.name}</h1>
        <div className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-amber-400/25 bg-amber-400/10 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-amber-300">
          <Lock size={11} />
          <span>{badge}</span>
        </div>
        {caption && <p className="mt-2 text-xs text-gray-400">{caption}</p>}
      </div>

      {mode === "pin" ? (
        <>
          {/* PIN dots */}
          <div key={shakeKey} className={`mt-7 flex items-center justify-center gap-4 ${status === "error" ? "animate-shake" : ""}`} aria-label={`${pin.length} of ${PIN_LENGTH} digits entered`}>
            {Array.from({ length: PIN_LENGTH }).map((_, i) => (
              <div
                key={i}
                className={`flex h-5 w-5 items-center justify-center rounded-full border-2 transition-all duration-150 ${dotClass(pin.length > i)} ${status === "loading" ? "animate-pulse" : ""}`}
              >
                {status === "success" && i === 1 && <Check size={11} className="text-emerald-950" strokeWidth={4} />}
              </div>
            ))}
          </div>

          {/* Status line */}
          <div className="mt-4 flex min-h-[2.5rem] items-center justify-center text-center" role="status" aria-live="polite">
            {locked ? (
              <div className="flex flex-col items-center gap-1 text-red-300">
                <span className="flex items-center gap-1.5 text-xs font-bold"><TimerReset size={14} /> Too many wrong attempts</span>
                <span className="font-mono text-lg font-bold tabular-nums text-red-200">{mm}:{ss}</span>
              </div>
            ) : status === "loading" ? (
              <span className="flex items-center gap-2 text-xs font-semibold text-amber-300"><Loader2 size={14} className="animate-spin" /> Checking…</span>
            ) : status === "success" ? (
              <span className="flex items-center gap-1.5 text-xs font-bold text-emerald-300"><ShieldCheck size={14} /> Unlocked</span>
            ) : message ? (
              <span className="flex items-center gap-1.5 text-xs font-semibold text-red-400"><AlertCircle size={14} className="shrink-0" /> {message}</span>
            ) : (
              <span className="text-xs text-gray-400">Enter your {PIN_LENGTH}-digit staff PIN</span>
            )}
          </div>

          {/* Keypad */}
          <div className="mt-3 grid grid-cols-3 gap-3">
            {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((d) => (
              <button key={d} type="button" disabled={busy || locked} onClick={() => pressDigit(d)} className={keyBase} aria-label={d}>
                {d}
              </button>
            ))}
            <button type="button" disabled={busy || pin.length === 0} onClick={clearAll}
              className={`${keyBase} !text-xs !font-bold tracking-wider !text-red-300 !bg-red-950/30 !border-red-500/20`} aria-label="Clear">
              CLEAR
            </button>
            <button type="button" disabled={busy || locked} onClick={() => pressDigit("0")} className={keyBase} aria-label="0">0</button>
            <button type="button" disabled={busy || locked || pin.length === 0} onClick={backspace} className={`${keyBase} flex items-center justify-center !text-gray-300`} aria-label="Backspace">
              <Delete size={22} />
            </button>
          </div>

          {allowPassword && (
            <button type="button" onClick={() => { setMode("password"); setMessage(""); setStatus("idle"); setPin(""); }}
              className="mx-auto mt-5 block text-xs font-semibold text-gray-400 underline underline-offset-4 hover:text-amber-300">
              Use password instead
            </button>
          )}
        </>
      ) : (
        <form
          className="mt-7"
          onSubmit={(e) => { e.preventDefault(); submit(password); }}
        >
          <label htmlFor="wb-pass" className="mb-2 block text-center text-xs font-semibold text-gray-300">Staff password</label>
          <div key={shakeKey} className={`relative ${status === "error" ? "animate-shake" : ""}`}>
            <input
              id="wb-pass"
              type={showPassword ? "text" : "password"}
              autoFocus
              autoComplete="current-password"
              disabled={busy || locked}
              value={password}
              onChange={(e) => { setPassword(e.target.value); setMessage(""); if (status === "error") setStatus("idle"); }}
              placeholder="Enter password"
              className="w-full rounded-2xl border border-white/15 bg-black/30 py-4 pl-4 pr-12 text-base text-white placeholder-gray-500 outline-none transition focus:border-amber-400 focus:ring-2 focus:ring-amber-400/30 disabled:opacity-50"
            />
            <button type="button" onClick={() => setShowPassword((s) => !s)} aria-label={showPassword ? "Hide password" : "Show password"}
              className="absolute right-3 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-gray-400 hover:text-white">
              {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
            </button>
          </div>

          <div className="mt-3 flex min-h-[2.5rem] items-center justify-center text-center" role="status" aria-live="polite">
            {locked ? (
              <span className="flex items-center gap-1.5 text-xs font-bold text-red-300"><TimerReset size={14} /> Try again in <span className="font-mono tabular-nums">{mm}:{ss}</span></span>
            ) : message ? (
              <span className="flex items-center gap-1.5 text-xs font-semibold text-red-400"><AlertCircle size={14} className="shrink-0" /> {message}</span>
            ) : null}
          </div>

          <button type="submit" disabled={busy || locked || password.length === 0}
            className="flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-amber-500 to-amber-700 py-4 text-sm font-extrabold uppercase tracking-wider text-white shadow-lg transition active:scale-[0.98] disabled:opacity-40">
            {status === "loading" ? <><Loader2 size={18} className="animate-spin" /> Checking…</> :
             status === "success" ? <><Check size={18} /> Unlocked</> :
             <><ShieldCheck size={18} /> Unlock</>}
          </button>

          <button type="button" onClick={() => { setMode("pin"); setMessage(""); setStatus("idle"); setPassword(""); }}
            className="mx-auto mt-5 block text-xs font-semibold text-gray-400 underline underline-offset-4 hover:text-amber-300">
            Use PIN keypad
          </button>
        </form>
      )}

      {footer && <div className="mt-6 border-t border-white/10 pt-4 text-center text-[11px] text-gray-500">{footer}</div>}
    </div>
  );
}
