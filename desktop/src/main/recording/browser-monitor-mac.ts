import { execFile } from 'child_process'
import { promisify } from 'util'

const execFileAsync = promisify(execFile)

interface BrowserInfo {
  url: string
  title: string
  browser: string
}

// ── AppleScript snippets ──────────────────────────────────────────────────────

const SCRIPTS = {
  chrome: `
    tell application "Google Chrome"
      if (count of windows) > 0 then
        set t to active tab of front window
        return (URL of t) & "|||" & (title of t)
      end if
    end tell
    return "|||"
  `,
  safari: `
    tell application "Safari"
      if (count of documents) > 0 then
        set d to front document
        return (URL of d) & "|||" & (name of d)
      end if
    end tell
    return "|||"
  `,
  brave: `
    tell application "Brave Browser"
      if (count of windows) > 0 then
        set t to active tab of front window
        return (URL of t) & "|||" & (title of t)
      end if
    end tell
    return "|||"
  `
}

async function runAppleScript(script: string): Promise<string> {
  const { stdout } = await execFileAsync('osascript', ['-e', script])
  return stdout.trim()
}

async function queryBrowser(name: keyof typeof SCRIPTS): Promise<BrowserInfo | null> {
  try {
    const result = await runAppleScript(SCRIPTS[name])
    const [url, title] = result.split('|||')
    if (!url || url.trim() === '') return null
    return { url: url.trim(), title: (title ?? '').trim(), browser: name }
  } catch {
    return null
  }
}

export async function getActiveBrowserUrlMac(): Promise<BrowserInfo | null> {
  // Try browsers in priority order; return first successful result
  for (const browser of (['chrome', 'safari', 'brave'] as const)) {
    const info = await queryBrowser(browser)
    if (info) return info
  }
  return null
}
