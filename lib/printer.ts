import { randomBytes, timingSafeEqual } from "node:crypto";
import { and, desc, eq, lt, or, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { printJobs, settings } from "@/lib/db/schema";
import { receiptBytes, testBytes, type PaperWidth } from "@/lib/escpos";
import { loadReceipt } from "@/lib/receipt";
import { STORE_NAME } from "@/lib/format";

/**
 * Receipt printing without the browser. A small helper program on the till computer asks this server
 * for the next receipt (long-polling /api/print/jobs), gets it as printer bytes and sends it straight
 * to the thermal printer. Settings and the helper's heartbeat live in the settings table.
 */
export type PrinterConfig = {
  /** Shared secret the helper sends; shown once in Admin → Settings → Printer and baked into the installer. */
  key: string;
  /** Windows name of the printer to use, e.g. "POS58". Empty = the first printer the helper reports. */
  printerName: string;
  paper: PaperWidth;
  cut: boolean;
  /** Print a receipt by itself after every till sale. */
  autoPrint: boolean;
};
export type PrinterStatus = {
  lastSeen: number | null;
  computer: string | null;
  /** Printers installed on the till computer, as the helper reports them. */
  printers: string[];
  version: string | null;
};

const CONFIG_KEY = "printer";
const STATUS_KEY = "printer_status";
/** The helper polls every 20 s; longer than this means it is not running. */
export const ONLINE_WITHIN = 45;
/** A receipt nobody could print within this time is dropped, so a helper coming back doesn't print a pile of old ones. */
const JOB_EXPIRES = 120;
/** A job claimed but never finished (helper died mid-print) goes back to the queue. */
const CLAIM_EXPIRES = 60;

async function readJson<T>(key: string): Promise<Partial<T>> {
  const row = await db.select({ value: settings.value }).from(settings).where(eq(settings.key, key)).get();
  if (!row) return {};
  try {
    return JSON.parse(row.value) as Partial<T>;
  } catch {
    return {};
  }
}

async function writeJson(key: string, value: unknown) {
  const now = Math.floor(Date.now() / 1000);
  const json = JSON.stringify(value);
  const exists = await db.select({ key: settings.key }).from(settings).where(eq(settings.key, key)).get();
  if (exists) await db.update(settings).set({ value: json, updatedAt: now }).where(eq(settings.key, key)).run();
  else await db.insert(settings).values({ key, value: json, updatedAt: now }).run();
}

export async function getPrinterConfig(): Promise<PrinterConfig> {
  const saved = await readJson<PrinterConfig>(CONFIG_KEY);
  const config: PrinterConfig = {
    key: saved.key || "",
    printerName: saved.printerName ?? "",
    paper: saved.paper === 80 ? 80 : 58,
    cut: saved.cut ?? true,
    autoPrint: saved.autoPrint ?? true,
  };
  if (!config.key) {
    config.key = randomBytes(24).toString("base64url");
    await writeJson(CONFIG_KEY, config);
  }
  return config;
}

export async function savePrinterConfig(patch: Partial<Omit<PrinterConfig, "key">>) {
  const current = await getPrinterConfig();
  await writeJson(CONFIG_KEY, { ...current, ...patch });
}

export async function getPrinterStatus(): Promise<PrinterStatus & { online: boolean }> {
  const s = await readJson<PrinterStatus>(STATUS_KEY);
  const lastSeen = s.lastSeen ?? null;
  return {
    lastSeen,
    computer: s.computer ?? null,
    printers: Array.isArray(s.printers) ? s.printers : [],
    version: s.version ?? null,
    online: !!lastSeen && Math.floor(Date.now() / 1000) - lastSeen < ONLINE_WITHIN,
  };
}

/** Called on every poll from the helper. The printer list only comes with some polls. */
export async function recordHeartbeat(info: { computer?: string; printers?: string[]; version?: string }) {
  const s = await readJson<PrinterStatus>(STATUS_KEY);
  await writeJson(STATUS_KEY, {
    lastSeen: Math.floor(Date.now() / 1000),
    computer: info.computer ?? s.computer ?? null,
    printers: info.printers ?? s.printers ?? [],
    version: info.version ?? s.version ?? null,
  });
}

export async function helperAuthorised(header: string | null) {
  const given = header?.replace(/^Bearer\s+/i, "").trim() ?? "";
  const { key } = await getPrinterConfig();
  const a = Buffer.from(given), b = Buffer.from(key);
  return a.length === b.length && a.length > 0 && timingSafeEqual(a, b);
}

/** Queues a receipt (or a test slip). Returns the job id. */
export async function enqueuePrint(job: { kind: "receipt"; orderId: number } | { kind: "test" }, requestedBy: string) {
  const row = await db
    .insert(printJobs)
    .values({ kind: job.kind, orderId: job.kind === "receipt" ? job.orderId : null, requestedBy })
    .returning({ id: printJobs.id })
    .get();
  return row.id;
}

/** After a till sale: queue the receipt when auto-print is on and the helper is running. */
export async function autoPrintReceipt(orderId: number, by: string) {
  const [config, status] = await Promise.all([getPrinterConfig(), getPrinterStatus()]);
  if (!config.autoPrint || !status.online) return null;
  return enqueuePrint({ kind: "receipt", orderId }, by);
}

/** The next job for the helper, marked as printing, with the bytes to send. */
export async function claimNextJob() {
  const now = Math.floor(Date.now() / 1000);
  await db
    .update(printJobs)
    .set({ status: "expired", finishedAt: now, error: "Not printed in time" })
    .where(and(eq(printJobs.status, "pending"), lt(printJobs.createdAt, now - JOB_EXPIRES)))
    .run();
  const next = await db
    .select()
    .from(printJobs)
    .where(or(eq(printJobs.status, "pending"), and(eq(printJobs.status, "printing"), lt(printJobs.claimedAt, now - CLAIM_EXPIRES))))
    .orderBy(printJobs.id)
    .limit(1)
    .get();
  if (!next) return null;
  await db
    .update(printJobs)
    .set({ status: "printing", claimedAt: now, attempts: sql`${printJobs.attempts} + 1` })
    .where(eq(printJobs.id, next.id))
    .run();
  const config = await getPrinterConfig();
  const status = await getPrinterStatus();
  const printer = config.printerName || status.printers[0] || "";
  let data: Buffer;
  if (next.kind === "test") data = testBytes(STORE_NAME, config.paper, config.cut, printer);
  else {
    const receipt = next.orderId ? await loadReceipt({ orderId: next.orderId }) : null;
    if (!receipt) {
      await finishJob(next.id, false, "Order not found");
      return null;
    }
    data = receiptBytes(receipt, config.paper, config.cut);
  }
  return { id: next.id, printer, data };
}

export async function finishJob(id: number, ok: boolean, error?: string) {
  await db
    .update(printJobs)
    .set({ status: ok ? "done" : "failed", error: ok ? null : (error || "Printing failed").slice(0, 300), finishedAt: Math.floor(Date.now() / 1000) })
    .where(eq(printJobs.id, id))
    .run();
}

export async function getJob(id: number) {
  return db.select().from(printJobs).where(eq(printJobs.id, id)).get();
}

export async function recentJobs(limit = 8) {
  return db.select().from(printJobs).orderBy(desc(printJobs.id)).limit(limit).all();
}
