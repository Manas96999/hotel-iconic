"use client";

import React, { Suspense, useCallback } from "react";
import { useSearchParams } from "next/navigation";
import PinLogin, { staffLoginRequest, type PinResult } from "@/components/common/PinLogin";

// Friendly name for the screen the staff member is about to open
const DESTINATIONS: Record<string, string> = {
  "/staff": "Staff Hub",
  "/kitchen": "Kitchen Display",
  "/pos": "POS & Billing",
  "/captain": "Captain App",
  "/cashier": "Cashier Desk",
};

function StaffLoginContent() {
  const searchParams = useSearchParams();
  const rawRedirect = searchParams.get("redirect") || "/staff";
  // Only allow in-app paths (blocks open-redirect tricks like //evil.com or https://evil.com)
  const redirectTarget = rawRedirect.startsWith("/") && !rawRedirect.startsWith("//") ? rawRedirect : "/staff";
  const destination = DESTINATIONS[redirectTarget.split("?")[0]] || redirectTarget;

  const handleSubmit = useCallback(async (code: string): Promise<PinResult> => {
    const station: "pos" | "captain" | "staff" = /^\/(pos|cashier)/i.test(redirectTarget)
      ? "pos"
      : /^\/captain/i.test(redirectTarget)
        ? "captain"
        : "staff";
    const result = await staffLoginRequest(code, station);
    if (result.ok) {
      sessionStorage.setItem("wb_station_unlocked", "true");
      setTimeout(() => { window.location.href = redirectTarget; }, 450); // let the green "Unlocked" state show
    }
    return result;
  }, [redirectTarget]);

  return (
    <div className="flex min-h-[100dvh] items-center justify-center bg-[radial-gradient(ellipse_at_top,#2a241a_0%,#14120E_60%)] p-4 text-white selection:bg-[#A18D6D] selection:text-white">
      <PinLogin
        badge="Staff Access"
        caption={`Opening ${destination}`}
        onSubmit={handleSubmit}
        footer={<>POS • Captain • Kitchen • Cashier</>}
      />
    </div>
  );
}

export default function StaffLoginPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[100dvh] items-center justify-center bg-[#14120E] p-4 text-white">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-amber-500 border-t-transparent" />
        </div>
      }
    >
      <StaffLoginContent />
    </Suspense>
  );
}
