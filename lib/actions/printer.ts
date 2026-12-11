"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionState } from "@/lib/actions/products";
import { logActivity } from "@/lib/audit";
import { getAdminSession, getStaffSession } from "@/lib/auth";
import { db } from "@/lib/db";
import { orders } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { enqueuePrint, getJob, getPrinterStatus, savePrinterConfig } from "@/lib/printer";
import { userMessage } from "@/lib/errors";

export async function savePrinterSettingsAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const me = await getAdminSession();
  if (!me) return { error: "Only a manager or the owner can change this." };
  const parsed = z
    .object({
      printerName: z.string().trim().max(200),
      paper: z.enum(["58", "80"]),
      cut: z.boolean(),
      autoPrint: z.boolean(),
    })
    .safeParse({
      printerName: formData.get("printerName") ?? "",
      paper: formData.get("paper") ?? "58",
      cut: formData.get("cut") === "on",
      autoPrint: formData.get("autoPrint") === "on",
    });
  if (!parsed.success) return { error: "Please check the form." };
  try {
    await savePrinterConfig({ printerName: parsed.data.printerName, paper: Number(parsed.data.paper) as 58 | 80, cut: parsed.data.cut, autoPrint: parsed.data.autoPrint });
    await logActivity(me, "settings", `${me.name} changed the receipt printer settings (${parsed.data.printerName || "first printer"}, ${parsed.data.paper}mm)`);
    revalidatePath("/admin/settings/printer");
    return { success: "Printer settings saved." };
  } catch (e) {
    return { error: userMessage(e, "Couldn't save the printer settings.") };
  }
}

export type PrintResult = { ok: true; jobId: number } | { ok: false; error: string };

/** Prints a test slip on the till printer. */
export async function printTestAction(): Promise<PrintResult> {
  const me = await getAdminSession();
  if (!me) return { ok: false, error: "Only a manager or the owner can do this." };
  const status = await getPrinterStatus();
  if (!status.online) return { ok: false, error: "The printer helper is not running on the till computer." };
  const jobId = await enqueuePrint({ kind: "test" }, me.name);
  revalidatePath("/admin/settings/printer");
  return { ok: true, jobId };
}

/** Prints (or reprints) an order's receipt on the till printer. */
export async function printReceiptAction(orderId: number): Promise<PrintResult> {
  const me = await getStaffSession();
  if (!me) return { ok: false, error: "Please sign in again." };
  const status = await getPrinterStatus();
  if (!status.online) return { ok: false, error: "The printer helper is not running on the till computer." };
  const order = await db.select({ id: orders.id }).from(orders).where(eq(orders.id, orderId)).get();
  if (!order) return { ok: false, error: "Order not found." };
  return { ok: true, jobId: await enqueuePrint({ kind: "receipt", orderId }, me.name) };
}

export type JobView = { status: "pending" | "printing" | "done" | "failed" | "expired"; error: string | null };

/** The till asks this a few times after a sale to show "Printed" or the printer's complaint. */
export async function printJobStatusAction(jobId: number): Promise<JobView | null> {
  if (!(await getStaffSession())) return null;
  const job = await getJob(jobId);
  return job ? { status: job.status as JobView["status"], error: job.error } : null;
}

/** Whether a till printer is available right now (helper seen in the last 45 s). */
export async function printerOnlineAction(): Promise<boolean> {
  if (!(await getStaffSession())) return false;
  return (await getPrinterStatus()).online;
}
