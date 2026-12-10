import { eq } from "drizzle-orm";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AutoPrint } from "@/components/invoice/auto-print";
import { formatOptions } from "@/lib/attributes";
import { db } from "@/lib/db";
import { orderItems, orders, staff } from "@/lib/db/schema";
import { money } from "@/lib/format";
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
 * Thermal receipt for a till sale or order, sized for the POS58 (58mm roll). Its driver prints the page from about
 * 5mm to 44mm across, so the receipt sits 6mm-41mm (35mm wide) whatever the print settings. Fits an 80mm roll too.
 * Pure black text at the usual 58mm receipt size, height follows the content.
 */
/** 10/12/2026 18:56: short enough for one line on 58mm paper. */
const receiptDate = (unix: number) =>
  new Date(unix * 1000).toLocaleString("en-GB", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }).replace(",", "");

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
      {/* No page size: the printer driver's roll decides; margin 0 keeps the receipt at the top. */}
      <style>{`@media print { @page { size: auto; margin: 0; } html, body { background: #fff !important; margin: 0 !important; min-height: 0 !important; } }`}</style>
      <AutoPrint auto={sp.print === "1"} />
      {/* Same 35mm width on screen and on paper, so what staff see is what prints. */}
      <div className="mx-auto w-fit bg-white px-3 py-2 print:w-full print:p-0">
        <article
          id="receipt"
          className="mx-auto w-[35mm] bg-white py-2 font-mono text-[10px] leading-[14px] text-black print:my-0 print:ml-[6mm] print:mr-0 print:py-0"
        >
          <header className="text-center">
            <p className="text-[14px] font-bold leading-[18px]">{store.name}</p>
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
          <p>Date: {receiptDate(order.createdAt)}</p>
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
          <p className="mt-1 flex justify-between text-[13px] font-bold leading-[18px]">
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
