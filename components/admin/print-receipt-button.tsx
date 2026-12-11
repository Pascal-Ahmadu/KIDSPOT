"use client";

import { PrinterIcon } from "@heroicons/react/24/outline";
import { useEffect, useState, useTransition } from "react";
import { printJobStatusAction, printReceiptAction } from "@/lib/actions/printer";
import { cn } from "@/lib/format";

type Note = { text: string; tone: "info" | "ok" | "bad" };

const LABELS = { printing: "Printing receipt…", done: "Receipt printed" };

/**
 * Follows a print job for up to ~25 s: "Printing…" while the helper works, then "Printed" or what went
 * wrong. `setNote` shows a message when there is no job (e.g. the helper is not running).
 */
export function usePrintJob(jobId: number | null, labels = LABELS) {
  const [manual, setNote] = useState<Note | null>(null);
  const [result, setResult] = useState<{ id: number; note: Note } | null>(null);
  useEffect(() => {
    if (!jobId) return;
    let tries = 0;
    const t = window.setInterval(async () => {
      const job = await printJobStatusAction(jobId);
      tries++;
      let note: Note;
      if (job?.status === "done") note = { text: labels.done, tone: "ok" };
      else if (job?.status === "failed" || job?.status === "expired") note = { text: job.error || "Printing failed", tone: "bad" };
      else if (tries < 16) return;
      else note = { text: "No answer from the printer. Is the till computer on?", tone: "bad" };
      window.clearInterval(t);
      setResult({ id: jobId, note });
    }, 1500);
    return () => window.clearInterval(t);
  }, [jobId, labels]);
  const finished = result && result.id === jobId ? result.note : null;
  const note = jobId ? (finished ?? { text: labels.printing, tone: "info" as const }) : manual;
  return { note, setNote, busy: !!jobId && !finished };
}

export function PrintNote({ note, className }: { note: Note | null; className?: string }) {
  if (!note) return null;
  return (
    <span role="status" className={cn("text-xs font-medium", note.tone === "ok" ? "text-[#10A957]" : note.tone === "bad" ? "text-accent" : "text-[#7C7C7C]", className)}>
      {note.text}
    </span>
  );
}

/**
 * "Print receipt" for an order. With the till printer helper running it prints straight on the thermal
 * printer and reports how it went; otherwise it opens the browser receipt page (fallbackHref).
 */
export function PrintReceiptButton({ orderId, printerOnline, fallbackHref, className }: { orderId: number; printerOnline: boolean; fallbackHref: string; className?: string }) {
  const [pending, start] = useTransition();
  const [jobId, setJobId] = useState<number | null>(null);
  const { note, setNote, busy } = usePrintJob(jobId);

  if (!printerOnline)
    return (
      <a href={fallbackHref} target="_blank" rel="noreferrer" className={cn("btn btn-ghost gap-2", className)} title="Opens the receipt to print from the browser">
        <PrinterIcon className="h-5 w-5" /> Print receipt
      </a>
    );
  return (
    <span className="inline-flex flex-col items-stretch gap-1">
      <button
        type="button"
        disabled={pending || busy}
        onClick={() =>
          start(async () => {
            const res = await printReceiptAction(orderId);
            if (res.ok) setJobId(res.jobId);
            else {
              setJobId(null);
              setNote({ text: res.error, tone: "bad" });
            }
          })
        }
        className={cn("btn btn-ghost gap-2", className)}
      >
        <PrinterIcon className="h-5 w-5" /> {busy ? "Printing…" : "Print receipt"}
      </button>
      <PrintNote note={note} className="text-center" />
    </span>
  );
}
