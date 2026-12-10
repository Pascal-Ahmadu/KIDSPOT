import { eq } from "drizzle-orm";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AutoPrint } from "@/components/invoice/auto-print";
import { formatOptions } from "@/lib/attributes";
import { db } from "@/lib/db";
import { orderItems, orders, staff } from "@/lib/db/schema";
import { formatDateTime, money } from "@/lib/format";
import { verifyOrderInvoiceToken } from "@/lib/invoice-link";
import { paymentLabel } from "@/lib/payments";
import { getStoreInfo } from "@/lib/settings";
import { socialLine } from "@/lib/store-info";

export const metadata: Metadata = {
  title: "Receipt",
  robots: { index: false },
};
export const dynamic = "force-dynamic";

/**
 * Thermal receipt for a till sale or order: 80mm roll (XPrinter XP-80, 72mm printable) by default, or 58mm
 * (POS58, 48mm printable) when chosen on the device (see AutoPrint). Pure black text, height follows the content.
 */
export default async function ReceiptPage({
  params,
  searchParams,
}: {
  params: Promise<{ number: string }>;
  searchParams: Promise<{ t?: string; print?: string }>;
}) {
  const [{ number }, sp] = await Promise.all([params, searchParams]);
  const orderNumber = decodeURIComponent(number);
  if (!verifyOrderInvoiceToken(orderNumber, sp.t)) notFound();
  const order = await db
    .select()
    .from(orders)
    .where(eq(orders.orderNumber, orderNumber))
    .get();
  if (!order) notFound();
  const [items, store, cashier] = await Promise.all([
    db.select().from(orderItems).where(eq(orderItems.orderId, order.id)).all(),
    getStoreInfo(),
    order.staffId
      ? db
          .select({ name: staff.name })
          .from(staff)
          .where(eq(staff.id, order.staffId))
          .get()
      : undefined,
  ]);
  const refunded = !!order.refundedAt || order.status === "cancelled";

  return (
    <main className="min-h-screen bg-[#F6F6F6] py-6 print:min-h-0 print:bg-white print:py-0">
      {/* Thermal paper: 80mm roll, no margins, height grows with the receipt. */}
      {/* No page size: the printer driver's 80mm roll decides; margin 0 keeps the receipt at the top. */}
      <style>{`@media print { @page { size: auto; margin: 0; } html, body { background: #fff !important; margin: 0 !important; min-height: 0 !important; } }
/* 58mm paper (POS58): the page is narrow, so the receipt fits the 48mm the head can print, centred. No setting needed. */
@media print and (max-width: 65mm) {
  #receipt { width: 46mm !important; margin: 0 auto !important; padding: 0 !important; font-size: 10px !important; line-height: 13px !important; }
  #receipt .receipt-title { font-size: 13px !important; line-height: 17px !important; }
  #receipt .receipt-total { font-size: 12px !important; line-height: 16px !important; }
}`}</style>
      <AutoPrint auto={sp.print === "1"} />
      {/* Same 72mm width on screen and on paper (the XP-80's printable width), so the measured length matches the print. */}
      <div className="mx-auto w-fit bg-white px-3 py-2 print:w-full print:p-0">
        <article
          id="receipt"
          className="mx-auto w-[68mm] bg-white py-2 font-mono text-[12px] leading-[16px] text-black print:w-full print:px-[3mm] print:text-[11px] print:leading-[15px]"
        >
          <header className="text-center">
            <p className="receipt-title text-[16px] font-bold leading-5">{store.name}</p>
            {store.addressLines.map((l) => (
              <p key={l}>{l}</p>
            ))}
            {store.phones.length > 0 && <p>Tel: {store.phones.join(" · ")}</p>}
            {store.email && <p className="break-all">{store.email}</p>}
          </header>

          <div className="my-2 border-t border-dashed border-black" />
          <p className="text-center font-bold">
            {refunded ? "REFUNDED" : "RECEIPT"}
          </p>
          <p>No: {order.orderNumber}</p>
          <p>Date: {formatDateTime(order.createdAt)}</p>
          {cashier && <p>Served by: {cashier.name}</p>}
          {order.shippingName && order.shippingName !== "Walk-in customer" && (
            <p>Customer: {order.shippingName}</p>
          )}

          <div className="my-2 border-t border-dashed border-black" />
          <ul className="grid gap-1.5">
            {items.map((i) => (
              <li key={i.id}>
                <p className="font-bold">{i.name}</p>
                {formatOptions(i.options) && <p>{formatOptions(i.options)}</p>}
                <p className="flex justify-between gap-2">
                  <span>
                    {i.quantity} x {money(i.unitPrice)}
                  </span>
                  <span>{money(i.lineTotal)}</span>
                </p>
              </li>
            ))}
          </ul>

          <div className="my-2 border-t border-dashed border-black" />
          <p className="flex justify-between">
            <span>Subtotal</span>
            <span>{money(order.subtotal)}</span>
          </p>
          {order.discount > 0 && (
            <p className="flex justify-between">
              <span>
                {order.loyaltyReward > 0 ? "Discount / reward" : "Discount"}
              </span>
              <span>-{money(order.discount)}</span>
            </p>
          )}
          {order.shippingFee > 0 && (
            <p className="flex justify-between">
              <span>Delivery</span>
              <span>{money(order.shippingFee)}</span>
            </p>
          )}
          <p className="receipt-total mt-1 flex justify-between text-[15px] font-bold leading-5">
            <span>TOTAL</span>
            <span>{money(order.total)}</span>
          </p>
          <p className="mt-1">Paid by: {paymentLabel(order.paymentMethod)}</p>

          <div className="my-2 border-t border-dashed border-black" />
          <footer className="text-center">
            <p className="font-bold">Thank you for shopping with us!</p>
            <p>Keep this receipt for returns and exchanges.</p>
            {socialLine(store.socials) && <p className="mt-1">{socialLine(store.socials)}</p>}
          </footer>
        </article>
      </div>
    </main>
  );
}
