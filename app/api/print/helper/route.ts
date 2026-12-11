import { readFile } from "node:fs/promises";
import path from "node:path";
import { getAdminSession } from "@/lib/auth";
import { siteUrl } from "@/lib/invoice-link";
import { getPrinterConfig } from "@/lib/printer";

export const dynamic = "force-dynamic";

/**
 * Downloads for the till computer. ?file=script is the helper itself (no secrets, so no sign-in needed:
 * the installer fetches it). Without ?file it is the one-click installer, which carries this shop's
 * printer key and so needs an owner or manager signed in.
 */
export async function GET(request: Request) {
  const file = new URL(request.url).searchParams.get("file");
  if (file === "script") {
    const script = await readFile(path.join(process.cwd(), "lib/printer-helper/printer.ps1"), "utf8");
    return new Response(script, { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
  }
  if (!(await getAdminSession())) return new Response("Please sign in as a manager or the owner.", { status: 401 });
  const { key } = await getPrinterConfig();
  const site = siteUrl();
  const lines = [
    "@echo off",
    "setlocal",
    "title Kidspot receipt printer",
    `set "SITE=${site}"`,
    `set "KEY=${key}"`,
    'set "DIR=%LOCALAPPDATA%\\Kidspot"',
    'set "STARTUP=%APPDATA%\\Microsoft\\Windows\\Start Menu\\Programs\\Startup"',
    // Full path: on some tills PowerShell is not on the PATH.
    'set "PS=%SystemRoot%\\System32\\WindowsPowerShell\\v1.0\\powershell.exe"',
    'if not exist "%PS%" ( echo Windows PowerShell was not found on this computer. & pause & exit /b 1 )',
    "echo Installing the Kidspot receipt printer helper...",
    'mkdir "%DIR%" 2>nul',
    'if exist "%DIR%\\printer.pid" for /f %%p in (%DIR%\\printer.pid) do taskkill /f /pid %%p >nul 2>&1',
    'echo {"site":"%SITE%","key":"%KEY%"}> "%DIR%\\config.json"',
    'del /q "%DIR%\\printer.ps1" 2>nul',
    // Download through WinHTTP: works with the PowerShell that Windows 7 came with. curl and bitsadmin as backups.
    `"%PS%" -NoProfile -ExecutionPolicy Bypass -Command "$h=New-Object -ComObject WinHttp.WinHttpRequest.5.1;$h.Open('GET','%SITE%/api/print/helper?file=script',$false);$h.Send();if($h.Status -eq 200){[IO.File]::WriteAllBytes('%DIR%\\printer.ps1',$h.ResponseBody)}"`,
    'if not exist "%DIR%\\printer.ps1" if exist "%SystemRoot%\\System32\\curl.exe" "%SystemRoot%\\System32\\curl.exe" -sSL "%SITE%/api/print/helper?file=script" -o "%DIR%\\printer.ps1"',
    'if not exist "%DIR%\\printer.ps1" bitsadmin /transfer KidspotPrinter /priority foreground "%SITE%/api/print/helper?file=script" "%DIR%\\printer.ps1" >nul 2>&1',
    'if not exist "%DIR%\\printer.ps1" ( echo Could not download the helper. Check the internet connection and run this again. & pause & exit /b 1 )',
    `> "%DIR%\\start.vbs" echo CreateObject("WScript.Shell").Run """%PS%"" -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File ""%DIR%\\printer.ps1""", 0, False`,
    'copy /y "%DIR%\\start.vbs" "%STARTUP%\\Kidspot receipt printer.vbs" >nul',
    'wscript "%DIR%\\start.vbs"',
    "echo.",
    "echo Done. The receipt printer helper is running and will start with Windows.",
    "echo Open Admin, Settings, Printer on the shop website to check it and print a test.",
    "pause",
    "",
  ];
  return new Response(lines.join("\r\n"), {
    headers: {
      "Content-Type": "application/octet-stream",
      "Content-Disposition": 'attachment; filename="Install Kidspot receipt printer.cmd"',
      "Cache-Control": "no-store",
    },
  });
}
