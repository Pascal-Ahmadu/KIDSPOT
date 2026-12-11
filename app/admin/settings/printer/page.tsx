import type { Metadata } from "next";
import { PrinterSettings } from "@/components/admin/printer-settings";
import { PageHeader } from "@/components/admin/ui";
import { getPrinterConfig, getPrinterStatus, recentJobs } from "@/lib/printer";

export const metadata: Metadata = { title: "Receipt printer" };
export const dynamic = "force-dynamic";

export default async function PrinterSettingsPage() {
  const [config, status, jobs] = await Promise.all([getPrinterConfig(), getPrinterStatus(), recentJobs()]);
  return (
    <div className="max-w-[880px]">
      <PageHeader title="Receipt printer" description="Receipts go straight from the till to the thermal printer, with no print window." />
      <PrinterSettings
        config={{ printerName: config.printerName, paper: config.paper, cut: config.cut, autoPrint: config.autoPrint }}
        status={status}
        jobs={jobs.map((j) => ({ id: j.id, kind: j.kind, status: j.status, error: j.error, requestedBy: j.requestedBy, createdAt: j.createdAt }))}
      />
    </div>
  );
}
