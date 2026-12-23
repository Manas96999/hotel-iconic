"use client";
// Offline-safe KOT & Settlement queue for staff/POS devices.
// If the network drops while punching an order or settling a bill, the operation is
// saved on the device and re-sent in chronological order when the connection returns.
const LS_KEY = 'wb_offline_orders';
const OPS_LS_KEY = 'wb_offline_ops';
const ID_MAP_LS_KEY = 'wb_offline_id_map';
const EVT = 'wb-offline-changed';

export type QueuedOrder = { key: string; body: unknown; ts: number };

export type OfflineOrderOp = {
  opId: string;
  type: 'order';
  localOrderId: number;
  clientKey: string;
  body: any;
  localOrder: any;
  ts: number;
};

export type OfflineSettleOp = {
  opId: string;
  type: 'settle';
  tableNumber: string;
  orderIds: number[];
  clientKeys: string[];
  body: any;
  settledSnapshot: any[];
  ts: number;
};

export type OfflineOp = OfflineOrderOp | OfflineSettleOp;

function read(): QueuedOrder[] {
  try { const v = JSON.parse(localStorage.getItem(LS_KEY) || '[]'); return Array.isArray(v) ? v : []; } catch { return []; }
}
function write(list: QueuedOrder[]) {
  try { localStorage.setItem(LS_KEY, JSON.stringify(list)); } catch {}
  window.dispatchEvent(new Event(EVT));
}

function readOps(): OfflineOp[] {
  if (typeof window === 'undefined') return [];
  try { const v = JSON.parse(localStorage.getItem(OPS_LS_KEY) || '[]'); return Array.isArray(v) ? v : []; } catch { return []; }
}
function writeOps(list: OfflineOp[]) {
  if (typeof window === 'undefined') return;
  try { localStorage.setItem(OPS_LS_KEY, JSON.stringify(list)); } catch {}
  window.dispatchEvent(new Event(EVT));
}

function readIdMap(): Record<string, number> {
  if (typeof window === 'undefined') return {};
  try {
    const v = JSON.parse(localStorage.getItem(ID_MAP_LS_KEY) || '{}');
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}
function writeIdMap(map: Record<string, number>) {
  if (typeof window === 'undefined') return;
  try {
    const keys = Object.keys(map);
    if (keys.length > 300) {
      for (const k of keys.slice(0, keys.length - 300)) delete map[k];
    }
    localStorage.setItem(ID_MAP_LS_KEY, JSON.stringify(map));
  } catch {}
}

export const newKey = () =>
  (typeof crypto !== 'undefined' && 'randomUUID' in crypto) ? crypto.randomUUID() : `k-${Date.now()}-${Math.random().toString(36).slice(2)}`;
export const pendingCount = () => (typeof window === 'undefined' ? 0 : read().length);
export const getOfflineOps = (): OfflineOp[] => readOps();
export const pendingOfflineCount = () => (typeof window === 'undefined' ? 0 : read().length + readOps().length);

export const onQueueChange = (fn: () => void) => {
  window.addEventListener(EVT, fn);
  return () => window.removeEventListener(EVT, fn);
};
export const onOfflineOpsChange = onQueueChange;

export function enqueueOrder(key: string, body: unknown) {
  const list = read();
  if (!list.some(q => q.key === key)) list.push({ key, body, ts: Date.now() });
  write(list);
}

export function enqueueOfflineOrder(op: Omit<OfflineOrderOp, 'opId' | 'type' | 'ts'>) {
  const list = readOps();
  if (!list.some(q => q.type === 'order' && q.clientKey === op.clientKey)) {
    list.push({ ...op, opId: newKey(), type: 'order', ts: Date.now() });
    writeOps(list);
  }
}

export function enqueueOfflineSettle(op: Omit<OfflineSettleOp, 'opId' | 'type' | 'ts'>) {
  const list = readOps();
  list.push({ ...op, opId: newKey(), type: 'settle', ts: Date.now() });
  writeOps(list);
}

/** True when the failure is a connectivity problem (worth queueing), not a server rejection. */
export const isNetworkError = (e: unknown) =>
  e instanceof TypeError || (typeof navigator !== 'undefined' && !navigator.onLine);

let flushing = false;
/** Sends queued legacy orders in order. Returns how many were delivered. */
export async function flushQueue(): Promise<number> {
  if (flushing || typeof window === 'undefined') return 0;
  flushing = true;
  let sent = 0;
  try {
    for (const q of read()) {
      try {
        const res = await fetch('/api/orders', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Idempotency-Key': q.key },
          body: JSON.stringify(q.body),
        });
        const permanent = res.ok || (res.status >= 400 && res.status < 500 && ![401, 403, 408, 429].includes(res.status));
        if (!permanent) break;
        write(read().filter(x => x.key !== q.key));
        if (res.ok) sent++;
      } catch {
        break;
      }
    }
  } finally {
    flushing = false;
  }
  return sent;
}

let flushingOps = false;
/** Sends queued POS offline orders & settlements in chronological order with local-to-server ID mapping. */
export async function flushOfflineOps(): Promise<number> {
  if (flushingOps || typeof window === 'undefined') return 0;
  if (typeof navigator !== 'undefined' && !navigator.onLine) return 0;
  flushingOps = true;
  let sent = 0;
  try {
    const idMap = readIdMap();

    // First flush any legacy queued orders
    await flushQueue();

    for (const op of readOps()) {
      try {
        if (op.type === 'order') {
          const res = await fetch('/api/orders', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Idempotency-Key': op.clientKey },
            body: JSON.stringify(op.body),
          });
          const permanent = res.ok || (res.status >= 400 && res.status < 500 && ![401, 403, 408, 429].includes(res.status));
          if (!permanent) break;
          if (res.ok) {
            const json = await res.json().catch(() => null);
            const serverId = Number(json?.order?.id ?? json?.id);
            if (Number.isFinite(serverId) && serverId > 0) {
              idMap[String(op.localOrderId)] = serverId;
              idMap[op.clientKey] = serverId;
              writeIdMap(idMap);
            }
            sent++;
          }
          writeOps(readOps().filter(x => x.opId !== op.opId));
        } else if (op.type === 'settle') {
          const resolvedIds = (op.orderIds || [])
            .map((id) => {
              const n = Number(id);
              if (n > 0) return n;
              return idMap[String(id)] || 0;
            })
            .filter((n) => n > 0);
          for (const ck of op.clientKeys || []) {
            const mapped = idMap[ck];
            if (mapped && !resolvedIds.includes(mapped)) resolvedIds.push(mapped);
          }

          if (resolvedIds.length === 0) {
            // Nothing resolvable on server; drop stale op
            writeOps(readOps().filter(x => x.opId !== op.opId));
            continue;
          }

          const staffPin = sessionStorage.getItem('wb_station_pin') || '1234';
          const res = await fetch('/api/orders/update', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-staff-pin': staffPin,
            },
            body: JSON.stringify({ ...op.body, orderIds: resolvedIds }),
          });
          const permanent = res.ok || (res.status >= 400 && res.status < 500 && ![401, 403, 408, 429].includes(res.status));
          if (!permanent) break;
          writeOps(readOps().filter(x => x.opId !== op.opId));
          if (res.ok) sent++;
        }
      } catch {
        break; // still offline
      }
    }
  } finally {
    flushingOps = false;
  }
  return sent;
}
