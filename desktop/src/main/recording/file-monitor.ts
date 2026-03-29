import { watch, FSWatcher, statSync } from 'fs'
import { join } from 'path'
import { app } from 'electron'

export interface FileEventData {
  filename: string
  path: string
  size?: number
  changeType: 'created' | 'modified'
}

export class FileMonitor {
  private watcher: FSWatcher | null = null
  private watchDir: string
  private knownFiles = new Set<string>()
  private onEvent: (data: FileEventData) => void

  constructor(watchDir?: string, onEvent?: (data: FileEventData) => void) {
    this.watchDir = watchDir ?? join(app.getPath('home'), 'Downloads')
    this.onEvent = onEvent ?? (() => {})
  }

  start(): void {
    if (this.watcher) return

    // Snapshot existing files so we can detect truly new ones
    try {
      const { readdirSync } = require('fs') as typeof import('fs')
      for (const f of readdirSync(this.watchDir)) {
        this.knownFiles.add(f)
      }
    } catch { /* directory may not exist */ }

    this.watcher = watch(this.watchDir, { persistent: false }, (_eventType, filename) => {
      if (!filename) return
      const filePath = join(this.watchDir, filename)
      const isNew = !this.knownFiles.has(filename)
      this.knownFiles.add(filename)

      let size: number | undefined
      try {
        size = statSync(filePath).size
      } catch { /* file may have been deleted immediately */ }

      this.onEvent({
        filename,
        path: filePath,
        size,
        changeType: isNew ? 'created' : 'modified'
      })
    })
  }

  stop(): void {
    this.watcher?.close()
    this.watcher = null
    this.knownFiles.clear()
  }
}
