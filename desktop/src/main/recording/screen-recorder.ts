import { desktopCapturer, systemPreferences } from 'electron'

export interface ScreenSource {
  id: string
  name: string
  thumbnailDataUrl: string
  isScreen: boolean
}

export async function getScreenSources(): Promise<ScreenSource[]> {
  const sources = await desktopCapturer.getSources({
    types: ['screen', 'window'],
    thumbnailSize: { width: 320, height: 180 }
  })

  return sources.map((s) => ({
    id: s.id,
    name: s.name,
    thumbnailDataUrl: s.thumbnail.toDataURL(),
    isScreen: s.id.startsWith('screen:')
  }))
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
