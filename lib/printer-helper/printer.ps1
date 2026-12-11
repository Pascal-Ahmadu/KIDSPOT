# Kidspot receipt printer helper
#
# Runs quietly on the till computer. Every few seconds it asks the shop website for the next receipt,
# receives it as printer bytes (ESC/POS) and sends it straight to the thermal printer through Windows,
# so no print window opens and nothing is resized or cut off. Installed by "Install Kidspot receipt
# printer.cmd" (Admin -> Settings -> Printer), which puts config.json next to this file.

$ErrorActionPreference = "Stop"
$Version = "1.0"
$Dir = Split-Path -Parent $MyInvocation.MyCommand.Path
$LogFile = Join-Path $Dir "printer.log"
$Config = Get-Content (Join-Path $Dir "config.json") -Raw | ConvertFrom-Json
$Site = $Config.site.TrimEnd("/")
$Headers = @{ Authorization = "Bearer " + $Config.key; "User-Agent" = "KidspotPrinter/$Version" }
Set-Content (Join-Path $Dir "printer.pid") $PID
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

function Log($msg) {
  if ((Test-Path $LogFile) -and (Get-Item $LogFile).Length -gt 1MB) { Clear-Content $LogFile }
  Add-Content $LogFile ("{0:yyyy-MM-dd HH:mm:ss}  {1}" -f (Get-Date), $msg)
}

# Sends raw bytes to a Windows printer (the spooler's RAW data type), as a receipt printer expects.
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class RawPrinter {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public class DOCINFO {
    [MarshalAs(UnmanagedType.LPWStr)] public string pDocName;
    [MarshalAs(UnmanagedType.LPWStr)] public string pOutputFile;
    [MarshalAs(UnmanagedType.LPWStr)] public string pDataType;
  }
  [DllImport("winspool.drv", EntryPoint = "OpenPrinterW", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool OpenPrinter(string name, out IntPtr printer, IntPtr defaults);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool ClosePrinter(IntPtr printer);
  [DllImport("winspool.drv", EntryPoint = "StartDocPrinterW", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern int StartDocPrinter(IntPtr printer, int level, [In] DOCINFO info);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool EndDocPrinter(IntPtr printer);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool StartPagePrinter(IntPtr printer);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool EndPagePrinter(IntPtr printer);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool WritePrinter(IntPtr printer, byte[] data, int count, out int written);

  public static void Send(string printerName, byte[] data) {
    IntPtr printer;
    if (!OpenPrinter(printerName, out printer, IntPtr.Zero))
      throw new Exception("Printer \"" + printerName + "\" not found (Windows error " + Marshal.GetLastWin32Error() + ")");
    try {
      DOCINFO info = new DOCINFO();
      info.pDocName = "Kidspot receipt";
      info.pDataType = "RAW";
      if (StartDocPrinter(printer, 1, info) == 0) throw new Exception("Could not start the print job (error " + Marshal.GetLastWin32Error() + ")");
      try {
        StartPagePrinter(printer);
        int written;
        if (!WritePrinter(printer, data, data.Length, out written) || written != data.Length)
          throw new Exception("Could not send the receipt to the printer (error " + Marshal.GetLastWin32Error() + ")");
        EndPagePrinter(printer);
      } finally { EndDocPrinter(printer); }
    } finally { ClosePrinter(printer); }
  }
}
"@

Add-Type -AssemblyName System.Drawing
function InstalledPrinters {
  $names = @()
  foreach ($p in [System.Drawing.Printing.PrinterSettings]::InstalledPrinters) { $names += $p }
  return ($names -join "|")
}

Log "Started (helper $Version) for $Site"
$lastList = [DateTime]::MinValue
while ($true) {
  try {
    $query = "computer=" + [Uri]::EscapeDataString($env:COMPUTERNAME) + "&version=$Version"
    # The printer list goes with the first poll and then every 10 minutes (new printers show up in Admin).
    if (((Get-Date) - $lastList).TotalMinutes -ge 10) {
      $query += "&printers=" + [Uri]::EscapeDataString((InstalledPrinters))
      $lastList = Get-Date
    }
    $resp = Invoke-WebRequest -Uri "$Site/api/print/jobs?$query" -Headers $Headers -TimeoutSec 45 -UseBasicParsing
    if ($resp.StatusCode -eq 200 -and $resp.Content) {
      $job = $resp.Content | ConvertFrom-Json
      $bytes = [Convert]::FromBase64String($job.data)
      $result = @{ ok = $true }
      try {
        if (-not $job.printer) { throw "No printer chosen. Pick one in Admin -> Settings -> Printer." }
        [RawPrinter]::Send($job.printer, $bytes)
        Log ("Printed job {0} on {1} ({2} bytes)" -f $job.id, $job.printer, $bytes.Length)
      } catch {
        $result = @{ ok = $false; error = $_.Exception.Message }
        Log ("Job {0} failed: {1}" -f $job.id, $_.Exception.Message)
      }
      Invoke-WebRequest -Uri "$Site/api/print/jobs/$($job.id)" -Method Post -Headers $Headers -ContentType "application/json" -Body ($result | ConvertTo-Json -Compress) -TimeoutSec 30 -UseBasicParsing | Out-Null
    }
  } catch {
    Log ("Connection problem: " + $_.Exception.Message)
    Start-Sleep -Seconds 5
  }
}
