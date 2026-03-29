import { execFile } from 'child_process'
import { promisify } from 'util'

const execFileAsync = promisify(execFile)

interface BrowserInfo {
  url: string
  title: string
  browser: string
}

// PowerShell script to read the address bar of Chrome or Edge via UI Automation
const PS_SCRIPT = `
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

function Get-BrowserUrl($processName, $browserName) {
  $procs = Get-Process -Name $processName -ErrorAction SilentlyContinue
  if (-not $procs) { return $null }
  foreach ($proc in $procs) {
    try {
      $root = [System.Windows.Automation.AutomationElement]::FromHandle($proc.MainWindowHandle)
      if (-not $root) { continue }
      $condition = New-Object System.Windows.Automation.PropertyCondition(
        [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
        [System.Windows.Automation.ControlType]::Edit)
      $edit = $root.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $condition)
      if ($edit) {
        $valuePattern = $edit.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
        $url = $valuePattern.Current.Value
        $title = $root.Current.Name
        return "$url|||$title|||$browserName"
      }
    } catch { continue }
  }
  return $null
}

$result = Get-BrowserUrl "chrome" "chrome"
if (-not $result) { $result = Get-BrowserUrl "msedge" "edge" }
if (-not $result) { $result = Get-BrowserUrl "brave" "brave" }
if ($result) { Write-Output $result } else { Write-Output "|||" }
`.trim()

export async function getActiveBrowserUrlWin(): Promise<BrowserInfo | null> {
  try {
    const { stdout } = await execFileAsync('powershell', [
      '-NonInteractive',
      '-NoProfile',
      '-Command',
      PS_SCRIPT
    ])
    const parts = stdout.trim().split('|||')
    const url = parts[0]?.trim()
    const title = parts[1]?.trim() ?? ''
    const browser = parts[2]?.trim() ?? 'unknown'
    if (!url) return null
    return { url, title, browser }
  } catch {
    return null
  }
}
