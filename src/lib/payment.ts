import { BRAND } from '@/lib/brand';

// Payment (UPI) settings, editable by the owner from Admin → Payment QR.
export type PaymentSettings = {
  upiId: string;          // e.g. hotel@okaxis
  payeeName: string;      // shown in the customer's UPI app
  mode: 'dynamic' | 'static';
  staticQrUrl: string;    // owner's own printed/bank QR image (used when mode = 'static')
};

export const DEFAULT_PAYMENT: PaymentSettings = {
  upiId: BRAND.upiId,
  payeeName: BRAND.name,
  mode: 'dynamic',
  staticQrUrl: '',
};

export const UPI_RE = /^[a-zA-Z0-9._-]{2,64}@[a-zA-Z][a-zA-Z0-9.-]{1,30}$/;

export function normalizePayment(input: any): PaymentSettings {
  const d = DEFAULT_PAYMENT;
  const upiId = typeof input?.upiId === 'string' && UPI_RE.test(input.upiId.trim()) ? input.upiId.trim() : d.upiId;
  const payeeName = typeof input?.payeeName === 'string' && input.payeeName.trim() ? input.payeeName.trim().slice(0, 60) : d.payeeName;
  const staticQrUrl = typeof input?.staticQrUrl === 'string' && /^https?:\/\//.test(input.staticQrUrl) ? input.staticQrUrl : '';
  const mode = input?.mode === 'static' && staticQrUrl ? 'static' : 'dynamic';
  return { upiId, payeeName, mode, staticQrUrl };
}

/** upi:// link with the exact amount filled in (dynamic QR) */
export function upiUri(s: PaymentSettings, amount: number | string, note: string): string {
  const am = Number(amount);
  return `upi://pay?pa=${encodeURIComponent(s.upiId)}&pn=${encodeURIComponent(s.payeeName)}` +
    `${Number.isFinite(am) && am > 0 ? `&am=${am.toFixed(2)}` : ''}&cu=INR&tn=${encodeURIComponent(note.slice(0, 40))}`;
}

/** Image URL to show as the pay QR. Static mode shows the owner's own QR image. */
export function payQrImage(s: PaymentSettings, amount: number | string, note: string, size = 180): string {
  if (s.mode === 'static' && s.staticQrUrl) return s.staticQrUrl;
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  return `${origin}/api/qr?size=${size}&data=${encodeURIComponent(upiUri(s, amount, note))}`;
}

export const isStaticQr = (s: PaymentSettings) => s.mode === 'static' && !!s.staticQrUrl;
