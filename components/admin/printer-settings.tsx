"use client";

import { ArrowDownTrayIcon, PrinterIcon } from "@heroicons/react/24/outline";
import { useRouter } from "next/navigation";
import { startTransition, useActionState, useEffect, useState, useTransition } from "react";
import { FieldHint } from "@/components/admin/field";
import { Select } from "@/components/ui/select";
import { printJobStatusAction, printTestAction, savePrinterSettingsAction } from "@/lib/actions/printer";
import type { ActionState } from "@/lib/actions/products";
import { cn, formatDateTime } from "@/lib/format";

type Config = { printerName: string; paper: 58 | 80; cut: boolean; autoPrint: boolean };
type Status = { online: boolean; lastSeen: number | null; computer: string | null; printers: string[]; version: string | null };
type Job = { id: number; kind: string; status: string; error: string | null; requestedBy: string | null; createdAt: number };

const JOB_LABEL: Record<string, string> = { pending: "Waiting", printing: "Printing", done: "Printed", failed: "Failed", expired: "Not printed in time" };

export function PrinterSettings({ config, status, jobs }: { config: Config; status: Status; jobs: Job[] }) {
  const router = useRouter();
  const [state, run, pending] = useActionState<ActionState, FormData>(savePrinterSettingsAction, {});
  const [test, setTest] = useState<{ jobId?: number; text: string; tone: "info" | "ok" | "bad" } | null>(null);
  const [testing, startTest] = useTransition();

  // The page refreshes itself so the helper's heartbeat and the printer list stay current.
  useEffect(() => {
    const t = window.setInterval(() => router.refresh(), 10_000);
    return () => window.clearInterval(t);
  }, [router]);

  // Follow a test print until the helper says how it went.
  useEffect(() => {
    if (!test?.jobId) return;
    const id = test.jobId;
    let tries = 0;
    const t = window.setInterval(async () => {
      const job = await printJobStatusAction(id);
      tries++;
      if (job?.status === "done") setTest({ text: "Printed. Check the slip: every line should be complete.", tone: "ok" });
      else if (job?.status === "failed" || job?.status === "expired") setTest({ text: job.error || "Printing failed.", tone: "bad" });
      else if (tries < 20) return;
      else setTest({ text: "No answer from the helper yet. Is the till computer on?", tone: "bad" });
      window.clearInterval(t);
      router.refresh();
    }, 1500);
    return () => window.clearInterval(t);
  }, [test?.jobId, router]);

  const printerOptions = [
    { value: "", label: status.printers[0] ? `First printer found (${status.printers[0]})` : "First printer found" },
    ...status.printers.map((p) => ({ value: p, label: p })),
    ...(config.printerName && !status.printers.includes(config.printerName) ? [{ value: config.printerName, label: config.printerName }] : []),
  ];

  return (
    <div className="grid gap-6">
      <section className="rounded-[8px] border border-line bg-card px-5 py-5 sm:px-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="flex items-center gap-2 text-lg font-bold text-ink">
              <span className={cn("inline-block h-2.5 w-2.5 rounded-full", status.online ? "bg-[#10A957]" : "bg-[#BDBDBD]")} aria-hidden />
              {status.online ? "Printer helper connected" : "Printer helper not running"}
            </h2>
            <p className="mt-1 text-sm text-[#7C7C7C]">
              {status.lastSeen
                ? `Last seen ${formatDateTime(status.lastSeen)}${status.computer ? ` on ${status.computer}` : ""}${status.printers.length ? ` · printers: ${status.printers.join(", ")}` : ""}`
                : "The helper has never connected. Install it on the till computer (below)."}
            </p>
          </div>
          <button type="button" onClick={() => startTest(async () => {
            const res = await printTestAction();
            setTest(res.ok ? { jobId: res.jobId, text: "Sent to the printer…", tone: "info" } : { text: res.error, tone: "bad" });
          })} disabled={testing || !status.online} className="btn btn-primary gap-2">
            <PrinterIcon className="h-5 w-5" /> Print a test slip
          </button>
        </div>
        {test && (
          <p role="status" className={cn("mt-3 text-sm font-medium", test.tone === "ok" ? "text-[#10A957]" : test.tone === "bad" ? "text-accent" : "text-[#7C7C7C]")}>
            {test.text}
          </p>
        )}
      </section>

      <section className="rounded-[8px] border border-line bg-card px-5 py-5 sm:px-6">
        <h2 className="text-lg font-bold text-ink">Settings</h2>
        <form
          action={run}
          onSubmit={(e) => {
            e.preventDefault();
            const data = new FormData(e.currentTarget);
            startTransition(() => run(data));
          }}
          className="mt-4 grid gap-5"
        >
          <div className="grid gap-5 sm:grid-cols-2">
            <div>
              <label className="label" htmlFor="printerName">
                Printer
              </label>
              <Select id="printerName" name="printerName" options={printerOptions} defaultValue={config.printerName} />
              <FieldHint>The printers on the till computer, as the helper reports them.</FieldHint>
            </div>
            <div>
              <label className="label" htmlFor="paper">
                Paper width
              </label>
              <Select id="paper" name="paper" options={[{ value: "58", label: "58 mm (POS58)" }, { value: "80", label: "80 mm (XP-80)" }]} defaultValue={String(config.paper)} />
              <FieldHint>58 mm fits 32 characters a line, 80 mm fits 48.</FieldHint>
            </div>
          </div>
          <div className="grid gap-4 border-t border-line pt-5">
            <label className="flex cursor-pointer items-start gap-3 text-sm">
              <input type="checkbox" name="autoPrint" defaultChecked={config.autoPrint} className="checkbox mt-0.5" />
              <span>
                <span className="block font-medium text-ink">Print a receipt after every till sale</span>
                <span className="block text-[#7C7C7C]">Prints by itself the moment the sale is completed. Staff can still reprint from the till or an order.</span>
              </span>
            </label>
            <label className="flex cursor-pointer items-start gap-3 text-sm">
              <input type="checkbox" name="cut" defaultChecked={config.cut} className="checkbox mt-0.5" />
              <span>
                <span className="block font-medium text-ink">Cut the paper after each receipt</span>
                <span className="block text-[#7C7C7C]">For printers with a cutter. Untick if odd letters print at the end of the receipt.</span>
              </span>
            </label>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-3">
            {state.success && !pending && (
              <p className="mr-auto text-sm font-medium text-[#10A957]" role="status">
                {state.success}
              </p>
            )}
            {state.error && !pending && (
              <p className="mr-auto text-sm font-medium text-accent" role="alert">
                {state.error}
              </p>
            )}
            <button type="submit" disabled={pending} className="btn btn-primary">
              {pending ? "Saving…" : "Save"}
            </button>
          </div>
        </form>
      </section>

      <section className="rounded-[8px] border border-line bg-card px-5 py-5 sm:px-6">
        <h2 className="text-lg font-bold text-ink">Set up the till computer</h2>
        <p className="mt-1 text-sm text-[#7C7C7C]">Once per computer (Windows 7, 10 or 11). Takes a minute and needs no printer settings afterwards.</p>
        <ol className="mt-4 grid gap-2 text-sm text-ink [counter-reset:step]">
          {[
            "On the till computer, sign in here and download the installer below.",
            'Open the downloaded file. If Windows says it "protected your PC", click More info, then Run anyway.',
            "Wait for “Done”, then come back here: the helper shows as connected and you can print a test slip.",
          ].map((step, i) => (
            <li key={i} className="flex gap-3">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-light text-xs font-bold text-brand">{i + 1}</span>
              <span className="pt-0.5">{step}</span>
            </li>
          ))}
        </ol>
        {/* A download, not a page: a plain link so the browser saves the file. */}
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a href="/api/print/helper" className="btn btn-ghost mt-5 gap-2">
          <ArrowDownTrayIcon className="h-5 w-5" /> Download the installer
        </a>
        <p className="mt-3 text-xs text-[#7C7C7C]">The helper starts with Windows and keeps a log in the Kidspot folder under the user&apos;s AppData\Local. Running the installer again updates it.</p>
      </section>

      {jobs.length > 0 && (
        <section className="rounded-[8px] border border-line bg-card px-5 py-5 sm:px-6">
          <h2 className="text-lg font-bold text-ink">Recent prints</h2>
          <ul className="mt-3 divide-y divide-line text-sm">
            {jobs.map((j) => (
              <li key={j.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span>
                  {j.kind === "test" ? "Test slip" : "Receipt"} · {formatDateTime(j.createdAt)}
                  {j.requestedBy ? ` · ${j.requestedBy}` : ""}
                </span>
                <span className={cn("font-medium", j.status === "done" ? "text-[#10A957]" : j.status === "failed" || j.status === "expired" ? "text-accent" : "text-[#7C7C7C]")}>
                  {JOB_LABEL[j.status] ?? j.status}
                  {j.error ? `: ${j.error}` : ""}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
