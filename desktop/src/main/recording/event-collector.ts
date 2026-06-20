import { createWriteStream, WriteStream } from 'fs'
import { getActiveBrowserUrl } from './browser-monitor'
import { getActiveWindow } from './window-monitor'
import { FileMonitor } from './file-monitor'
import { getSessionEventLogPath } from '../storage/file-store'
import type { RecordingEvent } from '@shared/types'

export class EventCollector {
  private sessionId: string
  private baseTimestamp: number
  private pollInterval: ReturnType<typeof setInterval> | null = null
  private fileMonitor: FileMonitor | null = null
  private stream: WriteStream | null = null
  private lastUrl: string | null = null
  private lastAppName: string | null = null

  constructor(sessionId: string, baseTimestamp: number) {
    this.sessionId = sessionId
    this.baseTimestamp = baseTimestamp
  }

  start(): void {
    const logPath = getSessionEventLogPath(this.sessionId)
    this.stream = createWriteStream(logPath, { flags: 'a', encoding: 'utf-8' })

    // ── File system monitor
    this.fileMonitor = new FileMonitor(undefined, (data) => {
      this.emit({
        timestamp: Date.now() - this.baseTimestamp,
        type: data.changeType === 'created' ? 'file-created' : 'file-modified',
        data: { filename: data.filename, path: data.path, size: data.size }
      })
    })
    this.fileMonitor.start()

    // ── Browser URL + window title poller (every 1500ms)
    this.pollInterval = setInterval(async () => {
      await Promise.all([this.pollBrowser(), this.pollWindow()])
    }, 1500)
  }

  private async pollBrowser(): Promise<void> {
    const info = await getActiveBrowserUrl()
    if (!info) return

    if (info.url !== this.lastUrl) {
      const prev = this.lastUrl
      this.lastUrl = info.url
      this.emit({
        timestamp: Date.now() - this.baseTimestamp,
        type: 'url-change',
        data: {
          url: info.url,
          title: info.title,
          browser: info.browser,
          previousUrl: prev ?? undefined
        }
      })
    }
  }

  private async pollWindow(): Promise<void> {
    const info = await getActiveWindow()
    if (!info) return

    if (info.appName !== this.lastAppName) {
      const prev = this.lastAppName
      this.lastAppName = info.appName
      this.emit({
        timestamp: Date.now() - this.baseTimestamp,
        type: 'window-change',
        data: {
          appName: info.appName,
          windowTitle: info.windowTitle,
          previousApp: prev ?? undefined
        }
      })
    }
  }

  appendEvent(event: RecordingEvent): void {
    this.emit(event)
  }

  private emit(event: RecordingEvent): void {
    this.stream?.write(JSON.stringify(event) + '\n')
  }

  async stop(): Promise<void> {
    if (this.pollInterval) {
      clearInterval(this.pollInterval)
      this.pollInterval = null
    }
    this.fileMonitor?.stop()

    const stream = this.stream
    this.stream = null
    if (!stream) return

    await new Promise<void>((resolve) => {
      stream.once('finish', () => resolve())
      stream.end()
    })
  }
}
