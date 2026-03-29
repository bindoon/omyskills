import { getActiveBrowserUrlMac } from './browser-monitor-mac'
import { getActiveBrowserUrlWin } from './browser-monitor-win'

export interface BrowserInfo {
  url: string
  title: string
  browser: string
}

export async function getActiveBrowserUrl(): Promise<BrowserInfo | null> {
  if (process.platform === 'darwin') {
    return getActiveBrowserUrlMac()
  } else if (process.platform === 'win32') {
    return getActiveBrowserUrlWin()
  }
  return null
}
