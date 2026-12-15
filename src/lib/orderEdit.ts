"use client";
// Cancel an item / reduce its quantity on an open order without prompting for a reason.
export async function editOrderItem(
  orderId: number, itemId: string, _itemName: string, currentQty: number, mode: 'minus' | 'cancel'
): Promise<{ ok: boolean; message: string }> {
  try {
    const res = await fetch('/api/orders/update', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        orderIds: [orderId],
        editItem: { itemId, newQty: mode === 'cancel' ? 0 : Math.max(0, Math.round((currentQty - 1) * 1000) / 1000) },
        reason: 'Cancelled by staff',
      }),
    });
    const j = await res.json();
    return { ok: !!j.success, message: j.message || (j.success ? 'Done' : 'Failed') };
  } catch {
    return { ok: false, message: 'No connection. Try again.' };
  }
}
