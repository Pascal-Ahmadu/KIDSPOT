"use client";

import { PrinterIcon } from "@heroicons/react/24/outline";
import { useEffect, useSyncExternalStore } from "react";
import { cn } from "@/lib/format";

/**
 * Opens the print window as soon as the receipt is shown (with ?print=1), plus a manual button.
 * The page size is left to the printer driver (80mm roll): Chrome fits and centres any CSS page size
 * onto a real printer's paper, which left blank space above the receipt. The receipt starts at the
 * top of the paper and the XP-80 driver cuts after the last line.
 *
 * Paper width is chosen per device and remembered: 80mm (XP-80) or 58mm (POS58, 48mm printable).
 * A 72mm receipt on 58mm paper comes out cut in half.
 */
type Paper = "80" | "58";
const KEY = "receipt-paper";
const subscribe = (onChange: () => void) => {
  window.addEventListener("storage", onChange);
  window.addEventListener("kidspot-paper", onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener("kidspot-paper", onChange);
  };
};
const readPaper = (): Paper => {
  try {
    return localStorage.getItem(KEY) === "58" ? "58" : "80";
  } catch {
    return "80";
  }
};

// 58mm roll: 48mm printable, smaller type so a line still fits about 30 characters.
const NARROW = `
#receipt { width: 48mm !important; }
#receipt .receipt-title { font-size: 14px !important; line-height: 18px !important; }
#receipt .receipt-total { font-size: 13px !important; line-height: 17px !important; }
@media print {
  #receipt { width: 48mm !important; margin: 0 auto !important; padding: 0 !important; font-size: 10px !important; line-height: 13px !important; }
}`;

export function AutoPrint({ auto }: { auto: boolean }) {
  const paper = useSyncExternalStore(subscribe, readPaper, () => "80" as Paper);
  useEffect(() => {
    if (!auto) return;
    const t = window.setTimeout(() => window.print(), 300);
    return () => window.clearTimeout(t);
  }, [auto]);
  const choose = (p: Paper) => {
    try {
      localStorage.setItem(KEY, p);
    } catch {}
    window.dispatchEvent(new Event("kidspot-paper"));
  };
  return (
    <div className="no-print mx-auto mb-4 grid max-w-[302px] gap-2 print:hidden">
      {paper === "58" && <style>{NARROW}</style>}
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => window.print()}
          className="btn btn-primary flex-1 gap-2"
        >
          <PrinterIcon className="h-5 w-5" /> Print receipt
        </button>
        <button
          type="button"
          onClick={() => window.close()}
          className="btn btn-ghost"
        >
          Close
        </button>
      </div>
      <div className="flex items-center justify-between gap-2 text-sm">
        <span className="text-[#7C7C7C]">Paper width</span>
        <div className="flex rounded-[8px] border border-line bg-white p-0.5" role="group" aria-label="Paper width">
          {(["80", "58"] as Paper[]).map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => choose(p)}
              aria-pressed={paper === p}
              className={cn(
                "rounded-[6px] px-3 py-1 font-medium transition-colors",
                paper === p ? "bg-brand text-white" : "text-ink hover:bg-[#F6F6F6]",
              )}
            >
              {p} mm
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
