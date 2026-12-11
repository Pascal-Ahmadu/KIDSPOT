import { claimNextJob, helperAuthorised, recordHeartbeat } from "@/lib/printer";

export const dynamic = "force-dynamic";

/** How long one poll waits for a receipt before answering "nothing yet" (the helper asks again at once). */
const HOLD_SECONDS = 20;

/**
 * The printer helper on the till computer calls this in a loop. The answer is the next receipt as
 * printer bytes (base64) and the printer to send it to, or 204 when there is nothing to print.
 * Each call also serves as the helper's heartbeat, so the till knows whether a printer is available.
 */
export async function GET(request: Request) {
  if (!(await helperAuthorised(request.headers.get("authorization")))) return new Response("Unauthorised", { status: 401 });
  const url = new URL(request.url);
  const printers = url.searchParams.get("printers");
  await recordHeartbeat({
    computer: url.searchParams.get("computer") ?? undefined,
    printers: printers === null ? undefined : printers.split("|").map((p) => p.trim()).filter(Boolean),
    version: url.searchParams.get("version") ?? undefined,
  });
  const until = Date.now() + HOLD_SECONDS * 1000;
  do {
    const job = await claimNextJob();
    if (job) return Response.json({ id: job.id, printer: job.printer, data: job.data.toString("base64") });
    await new Promise((r) => setTimeout(r, 700));
  } while (Date.now() < until && !request.signal.aborted);
  await recordHeartbeat({});
  return new Response(null, { status: 204 });
}
