import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { orderItems, orders, staff } from "@/lib/db/schema";
import { getStoreInfo } from "@/lib/settings";

/** Everything a receipt shows for one order, shared by the browser receipt page and the thermal printer. */
export type Receipt = NonNullable<Awaited<ReturnType<typeof loadReceipt>>>;

export async function loadReceipt(by: { orderNumber: string } | { orderId: number }) {
  const order = await db
    .select()
    .from(orders)
    .where("orderNumber" in by ? eq(orders.orderNumber, by.orderNumber) : eq(orders.id, by.orderId))
    .get();
  if (!order) return null;
  const [items, store, cashier] = await Promise.all([
    db.select().from(orderItems).where(eq(orderItems.orderId, order.id)).all(),
    getStoreInfo(),
    order.staffId ? db.select({ name: staff.name }).from(staff).where(eq(staff.id, order.staffId)).get() : undefined,
  ]);
  return { order, items, store, cashier: cashier ?? null, refunded: !!order.refundedAt || order.status === "cancelled" };
}
