// Billing options the owner can set: optional AC-hall charge and when the business day rolls over.
export interface BillingSettings {
  acEnabled: boolean;               // add an AC hall charge to every bill (staff can waive it per bill)
  acMode: 'percent' | 'flat';       // % of food after discount, or a fixed ₹ amount per bill
  acValue: number;
  acLabel: string;
  dayStartHour: number;             // business day runs from this IST hour to the same hour next day (0-8)
}

export const DEFAULT_BILLING: BillingSettings = {
  acEnabled: false, acMode: 'percent', acValue: 0, acLabel: 'AC Hall Charge', dayStartHour: 4,
};

export function normalizeBilling(raw: any): BillingSettings {
  const r = raw && typeof raw === 'object' ? raw : {};
  const hour = Math.round(Number(r.dayStartHour));
  const val = Number(r.acValue);
  return {
    acEnabled: r.acEnabled === true,
    acMode: r.acMode === 'flat' ? 'flat' : 'percent',
    acValue: Number.isFinite(val) && val > 0 ? Math.min(val, r.acMode === 'flat' ? 5000 : 30) : 0,
    acLabel: String(r.acLabel || DEFAULT_BILLING.acLabel).trim().slice(0, 30) || DEFAULT_BILLING.acLabel,
    dayStartHour: Number.isFinite(hour) && hour >= 0 && hour <= 8 ? hour : DEFAULT_BILLING.dayStartHour,
  };
}

/** AC charge in whole rupees for a bill whose food total (after discount) is `net`. */
export function acAmount(net: number, s: BillingSettings): number {
  if (!s.acEnabled || s.acValue <= 0 || net <= 0) return 0;
  return s.acMode === 'flat' ? Math.round(s.acValue) : Math.round(net * s.acValue / 100);
}

export const acText = (s: BillingSettings) =>
  `${s.acLabel}${s.acMode === 'percent' ? ` (${s.acValue}%)` : ''}`;
