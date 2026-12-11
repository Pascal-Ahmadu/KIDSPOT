# Kidspot receipt printer helper
#
# Runs quietly on the till computer. Every few seconds it asks the shop website for the next receipt,
# receives it as printer bytes (ESC/POS) and sends it straight to the thermal printer through Windows,
# so no print window opens and nothing is resized or cut off. Installed by "Install Kidspot receipt
# printer.cmd" (Admin -> Settings -> Receipt printer), which puts config.json next to this file.
#
# Written for PowerShell 2.0 (Windows 7) upwards: networking goes through WinHTTP, which every Windows
# since 7 has, and JSON is read with plain text matching, so nothing newer is needed.

$ErrorActionPreference = "Stop"
$Version = "1.1"
$Dir = Split-Path -Parent $MyInvocation.MyCommand.Path
$LogFile = Join-Path $Dir "printer.log"

function Log($msg) {
  if ((Test-Path $LogFile) -and (Get-Item $LogFile).Length -gt 1MB) { Clear-Content $LogFile }
  Add-Content $LogFile ("{0:yyyy-MM-dd HH:mm:ss}  {1}" -f (Get-Date), $msg)
}

# The value of one string field of a small JSON object we produced ourselves.
function JsonField($json, $name) {
  $m = [regex]::Match($json, '"' + $name + '"\s*:\s*"((?:[^"\\]|\\.)*)"')
  if (-not $m.Success) { return $null }
  return $m.Groups[1].Value.Replace('\"', '"').Replace('\/', '/').Replace('\\', '\')
}
function JsonNumber($json, $name) {
  $m = [regex]::Match($json, '"' + $name + '"\s*:\s*(\d+)')
  if ($m.Success) { return [int]$m.Groups[1].Value } else { return $null }
}
function JsonString($s) {
  $s = $s.Replace('\', '\\').Replace('"', '\"').Replace("`r", ' ').Replace("`n", ' ').Replace("`t", ' ')
  return '"' + $s + '"'
}

$ConfigText = [IO.File]::ReadAllText((Join-Path $Dir "config.json"))
$Site = (JsonField $ConfigText "site").TrimEnd("/")
$Key = JsonField $ConfigText "key"
Set-Content (Join-Path $Dir "printer.pid") $PID

# HTTP through WinHTTP (works on Windows 7 with its original PowerShell). Returns status and body text.
function Http($method, $url, $body) {
  $h = New-Object -ComObject WinHttp.WinHttpRequest.5.1
  $h.SetTimeouts(15000, 15000, 30000, 60000)
  $h.Open($method, $url, $false)
  $h.SetRequestHeader("Authorization", "Bearer " + $Key)
  $h.SetRequestHeader("User-Agent", "KidspotPrinter/" + $Version)
  if ($body -ne $null) {
    $h.SetRequestHeader("Content-Type", "application/json")
    $h.Send($body)
  } else {
    $h.Send()
  }
  return @{ Status = [int]$h.Status; Text = [string]$h.ResponseText }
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
  return [string]::Join("|", $names)
}

Log ("Started (helper " + $Version + ", PowerShell " + $PSVersionTable.PSVersion.Major + ") for " + $Site)
$lastList = [DateTime]::MinValue
while ($true) {
  try {
    $query = "computer=" + [Uri]::EscapeDataString($env:COMPUTERNAME) + "&version=" + $Version
    # The printer list goes with the first poll and then every 10 minutes (new printers show up in Admin).
    if (((Get-Date) - $lastList).TotalMinutes -ge 10) {
      $query += "&printers=" + [Uri]::EscapeDataString((InstalledPrinters))
      $lastList = Get-Date
    }
    $resp = Http "GET" ($Site + "/api/print/jobs?" + $query) $null
    if ($resp.Status -eq 200 -and $resp.Text) {
      $id = JsonNumber $resp.Text "id"
      $printer = JsonField $resp.Text "printer"
      $bytes = [Convert]::FromBase64String((JsonField $resp.Text "data"))
      $result = '{"ok":true}'
      try {
        if (-not $printer) { throw "No printer chosen. Pick one in Admin -> Settings -> Receipt printer." }
        [RawPrinter]::Send($printer, $bytes)
        Log ("Printed job " + $id + " on " + $printer + " (" + $bytes.Length + " bytes)")
      } catch {
        $err = $_.Exception.Message
        if ($_.Exception.InnerException) { $err = $_.Exception.InnerException.Message }
        $result = '{"ok":false,"error":' + (JsonString $err) + '}'
        Log ("Job " + $id + " failed: " + $err)
      }
      Http "POST" ($Site + "/api/print/jobs/" + $id) $result | Out-Null
    } elseif ($resp.Status -ne 204) {
      Log ("Server answered " + $resp.Status + ": " + $resp.Text)
      Start-Sleep -Seconds 10
    }
  } catch {
    Log ("Connection problem: " + $_.Exception.Message)
    Start-Sleep -Seconds 5
  }
}
