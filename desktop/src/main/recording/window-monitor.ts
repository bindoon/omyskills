import { execFile } from 'child_process'
import { promisify } from 'util'

const execFileAsync = promisify(execFile)

export interface ActiveWindowInfo {
  appName: string
  windowTitle: string
}

async function getActiveWindowMac(): Promise<ActiveWindowInfo | null> {
  const script = `
    tell application "System Events"
      set frontApp to first application process whose frontmost is true
      set appName to name of frontApp
      set windowTitle to ""
      try
        set windowTitle to name of front window of frontApp
      end try
      return appName & "|||" & windowTitle
    end tell
  `
  try {
    const { stdout } = await execFileAsync('osascript', ['-e', script])
    const [appName, windowTitle] = stdout.trim().split('|||')
    if (!appName) return null
    return { appName: appName.trim(), windowTitle: (windowTitle ?? '').trim() }
  } catch {
    return null
  }
}

async function getActiveWindowWin(): Promise<ActiveWindowInfo | null> {
  const script = `
    Add-Type @"
    using System;
    using System.Runtime.InteropServices;
    using System.Text;
    public class Win32 {
      [DllImport("user32.dll")]
      public static extern IntPtr GetForegroundWindow();
      [DllImport("user32.dll")]
      public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);
      [DllImport("user32.dll")]
      public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
    }
"@
    $hwnd = [Win32]::GetForegroundWindow()
    $sb = New-Object System.Text.StringBuilder 256
    [Win32]::GetWindowText($hwnd, $sb, 256) | Out-Null
    $title = $sb.ToString()
    $pid = 0
    [Win32]::GetWindowThreadProcessId($hwnd, [ref]$pid) | Out-Null
    $proc = Get-Process -Id $pid -ErrorAction SilentlyContinue
    $appName = if ($proc) { $proc.ProcessName } else { "unknown" }
    Write-Output "$appName|||$title"
  `.trim()
  try {
    const { stdout } = await execFileAsync('powershell', [
      '-NonInteractive', '-NoProfile', '-Command', script
    ])
    const [appName, windowTitle] = stdout.trim().split('|||')
    if (!appName) return null
    return { appName: appName.trim(), windowTitle: (windowTitle ?? '').trim() }
  } catch {
    return null
  }
}

export async function getActiveWindow(): Promise<ActiveWindowInfo | null> {
  if (process.platform === 'darwin') return getActiveWindowMac()
  if (process.platform === 'win32') return getActiveWindowWin()
  return null
}
