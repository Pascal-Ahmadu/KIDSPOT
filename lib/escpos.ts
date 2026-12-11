import { formatOptions } from "@/lib/attributes";
import { money } from "@/lib/format";
import { paymentLabel } from "@/lib/payments";
import type { Receipt } from "@/lib/receipt";
import { socialLine } from "@/lib/store-info";

/**
 * Builds a receipt as ESC/POS bytes, the command language of thermal receipt printers (POS58, XP-80 and
 * the like). The printer lays the text out itself, one fixed-width character at a time, so nothing is
 * scaled, shifted or cut off the way a printed web page can be. 58mm paper fits 32 characters a line,
 * 80mm fits 48.
 */
export type PaperWidth = 58 | 80;
export const COLUMNS: Record<PaperWidth, number> = { 58: 32, 80: 48 };

const ESC = 0x1b;
const GS = 0x1d;
const cmd = {
  init: [ESC, 0x40],
  left: [ESC, 0x61, 0],
  center: [ESC, 0x61, 1],
  boldOn: [ESC, 0x45, 1],
  boldOff: [ESC, 0x45, 0],
  normal: [GS, 0x21, 0x00],
  tall: [GS, 0x21, 0x01],
  big: [GS, 0x21, 0x11],
  feed: (n: number) => [ESC, 0x64, n],
  cut: [GS, 0x56, 0x42, 0x00],
};

/** Thermal printers only know plain ASCII, so ₦ becomes N and accents are dropped. */
function ascii(text: string) {
  return text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/₦/g, "N")
    .replace(/[×]/g, "x")
    .replace(/[–—]/g, "-")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[•·]/g, "*")
    .replace(/[^\x20-\x7e]/g, "?");
}

export function wrap(text: string, cols: number): string[] {
  const out: string[] = [];
  for (const para of ascii(text).split("\n")) {
    let line = "";
    for (const word of para.split(/\s+/).filter(Boolean)) {
      if (word.length > cols) {
        if (line) out.push(line);
        line = "";
        for (let i = 0; i < word.length; i += cols) out.push(word.slice(i, i + cols));
        continue;
      }
      if ((line + " " + word).trim().length > cols) {
        out.push(line);
        line = word;
      } else line = (line + " " + word).trim();
    }
    out.push(line);
  }
  return out;
}

/** "Subtotal           N18,000": left and right text on one line, or the right on its own line if it can't fit. */
export function sides(left: string, right: string, cols: number): string[] {
  const l = ascii(left), r = ascii(right);
  if (l.length + 1 + r.length <= cols) return [l + " ".repeat(cols - l.length - r.length) + r];
  return [...wrap(l, cols), " ".repeat(Math.max(0, cols - r.length)) + r];
}

export class Builder {
  private parts: number[] = [];
  constructor(readonly cols: number) {
    this.raw(cmd.init);
  }
  raw(bytes: number[]) {
    this.parts.push(...bytes);
    return this;
  }
  text(s: string) {
    for (const line of wrap(s, this.cols)) this.parts.push(...Buffer.from(line, "latin1"), 0x0a);
    return this;
  }
  /** One line with a left and a right part. */
  row(left: string, right: string) {
    for (const line of sides(left, right, this.cols)) this.parts.push(...Buffer.from(line, "latin1"), 0x0a);
    return this;
  }
  rule() {
    this.parts.push(...Buffer.from("-".repeat(this.cols), "latin1"), 0x0a);
    return this;
  }
  bold(on: boolean) {
    return this.raw(on ? cmd.boldOn : cmd.boldOff);
  }
  align(a: "left" | "center") {
    return this.raw(a === "center" ? cmd.center : cmd.left);
  }
  size(s: "normal" | "tall" | "big") {
    return this.raw(cmd[s]);
  }
  bytes() {
    return Buffer.from(this.parts);
  }
}

export function receiptBytes(r: Receipt, paper: PaperWidth, cut: boolean) {
  const cols = COLUMNS[paper];
  const b = new Builder(cols);
  const { order, items, store } = r;

  b.align("center").bold(true);
  // Double-size letters take two columns each; a long shop name gets double height only.
  b.size(store.name.length * 2 <= cols ? "big" : "tall").text(store.name).size("normal").bold(false);
  for (const l of store.addressLines) b.text(l);
  if (store.phones.length) b.text(`Tel: ${store.phones.join(" / ")}`);
  if (store.email) b.text(store.email);

  b.align("left").rule();
  b.align("center").bold(true).text(r.refunded ? "REFUNDED" : "RECEIPT").bold(false).align("left");
  b.text(`No: ${order.orderNumber}`);
  b.text(`Date: ${receiptDate(order.createdAt)}`);
  if (r.cashier) b.text(`Served by: ${r.cashier.name}`);
  if (order.shippingName && order.shippingName !== "Walk-in customer") b.text(`Customer: ${order.shippingName}`);

  b.rule();
  for (const i of items) {
    b.bold(true).text(i.name).bold(false);
    const opts = formatOptions(i.options);
    if (opts) b.text(opts);
    b.row(`${i.quantity} x ${money(i.unitPrice)}`, money(i.lineTotal));
  }

  b.rule();
  b.row("Subtotal", money(order.subtotal));
  if (order.discount > 0) b.row(order.loyaltyReward > 0 ? "Discount / reward" : "Discount", `-${money(order.discount)}`);
  if (order.shippingFee > 0) b.row("Delivery", money(order.shippingFee));
  b.bold(true).size("tall").row("TOTAL", money(order.total)).size("normal").bold(false);
  b.text(`Paid by: ${paymentLabel(order.paymentMethod)}`);

  b.rule().align("center");
  b.bold(true).text("Thank you for shopping with us!").bold(false);
  b.text("Keep this receipt for returns and exchanges.");
  const socials = socialLine(store.socials);
  if (socials) b.text(socials);

  b.raw(cmd.feed(3));
  if (cut) b.raw(cmd.cut);
  return b.bytes();
}

/** A short test slip so staff can see the helper and printer are talking. */
export function testBytes(storeName: string, paper: PaperWidth, cut: boolean, printer: string) {
  const b = new Builder(COLUMNS[paper]);
  b.align("center").bold(true).size("big").text(storeName).size("normal").bold(false);
  b.text("Printer test").text(receiptDate(Math.floor(Date.now() / 1000)));
  b.align("left").rule();
  b.text(`Printer: ${printer}`);
  b.text(`Paper: ${paper}mm, ${COLUMNS[paper]} characters a line`);
  b.text("0123456789".repeat(5).slice(0, COLUMNS[paper]));
  b.row("Left side", "Right side");
  b.rule().align("center").text("If every line above is complete,").text("receipts will print correctly.");
  b.raw(cmd.feed(3));
  if (cut) b.raw(cmd.cut);
  return b.bytes();
}

/** 10/12/2026 18:56 in Nigerian time. */
export function receiptDate(unix: number) {
  return new Date(unix * 1000)
    .toLocaleString("en-GB", { timeZone: "Africa/Lagos", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" })
    .replace(",", "");
}
