import { desktopCapturer, systemPreferences } from 'electron'

export interface ScreenSource {
  id: string
  name: string
  thumbnailDataUrl: string
  isScreen: boolean
}

export async function getScreenSources(): Promise<ScreenSource[]> {
  const sources = await desktopCapturer.getSources({
    types: ['screen'],
    thumbnailSize: { width: 320, height: 180 }
  })

  return sources.map((s) => ({
    id: s.id,
    name: s.name,
    thumbnailDataUrl: s.thumbnail.isEmpty() ? buildPlaceholderThumbnail(s.name) : s.thumbnail.toDataURL(),
    isScreen: s.id.startsWith('screen:')
  }))
}

function buildPlaceholderThumbnail(name: string): string {
  const safeName = escapeHtml(name || 'Screen')
  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="320" height="180" viewBox="0 0 320 180">
      <defs>
        <linearGradient id="bg" x1="0" x2="1" y1="0" y2="1">
          <stop offset="0%" stop-color="#22304a" />
          <stop offset="100%" stop-color="#111827" />
        </linearGradient>
      </defs>
      <rect width="320" height="180" rx="12" fill="url(#bg)" />
      <rect x="28" y="28" width="264" height="96" rx="10" fill="#0f172a" stroke="#475569" />
      <rect x="122" y="132" width="76" height="8" rx="4" fill="#475569" />
      <text x="160" y="158" text-anchor="middle" fill="#e5e7eb" font-size="16" font-family="Arial, sans-serif">${safeName}</text>
    </svg>
  `.trim()

  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export type PermissionStatus = 'granted' | 'denied' | 'not-determined' | 'restricted' | 'unknown'

export interface PermissionsStatus {
  screenRecording: PermissionStatus
  microphone: PermissionStatus
}

export function checkPermissions(): PermissionsStatus {
  if (process.platform !== 'darwin') {
    // Windows does not require explicit permission for screen recording
    return { screenRecording: 'granted', microphone: 'granted' }
  }

  const screen = systemPreferences.getMediaAccessStatus('screen') as PermissionStatus
  const mic = systemPreferences.getMediaAccessStatus('microphone') as PermissionStatus

  return { screenRecording: screen, microphone: mic }
}

export async function requestMicrophonePermission(): Promise<boolean> {
  if (process.platform !== 'darwin') return true
  return systemPreferences.askForMediaAccess('microphone')
}
