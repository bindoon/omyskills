import { IpcMain, WebContents, shell, globalShortcut, desktopCapturer } from 'electron'
import { readFile, writeFile, mkdir } from 'fs/promises'
import { existsSync } from 'fs'
import { join } from 'path'
import { IPC } from '@shared/ipc-channels'
import type {
  StartRecordingPayload,
  StopRecordingResult,
  StartAnalysisPayload,
  CreateSkillPayload,
  Keyframe,
  AppendRecordingEventPayload,
  AppendRecordingEventResult,
  RecordingEvent,
  KeyframeTrigger
} from '@shared/types'
import {
  getScreenSources,
  checkPermissions
} from '../recording/screen-recorder'
import { EventCollector } from '../recording/event-collector'
import {
  generateSessionId,
  createSessionDirectories,
  getSessionDir,
  getSessionVideoPath,
  getSessionAudioPath,
  getSessionTimelinePath,
  getSessionStoryPath,
  getSessionSkillPath,
  getSessionSkillJsonPath,
  getSessionSkillGoalPath,
  getSessionKeyframesManifestPath,
  getSessionKeyframesDir,
  getSessionAnalysisDir,
  resolveSessionAssetPath
} from '../storage/file-store'
import {
  createSession,
  updateSessionOnStop,
  updateSessionStatus,
  updateSessionTitle,
  getSession,
  listSessions,
  deleteSession
} from '../storage/database'
import { runAnalysis } from '../analysis/pipeline'
import { runSkillCreation, readSkillGoal } from '../analysis/skill-creation'
import { parseStorySummary } from '../analysis/story-summary'
import { loadDevCredentials } from '../config/dev-credentials'

// Active recording state
interface ActiveRecording {
  sessionId: string
  baseTimestamp: number
  eventCollector: EventCollector
  rendererSender: WebContents | null
}

const SCREENSHOT_SHORTCUT = process.platform === 'darwin' ? 'Command+Shift+S' : 'Ctrl+Shift+S'

let activeRecording: ActiveRecording | null = null

export function registerIpcHandlers(ipcMain: IpcMain): void {
  // ── Screen sources ────────────────────────────────────────────────────────
  ipcMain.handle(IPC.GET_SOURCES, async () => {
    return getScreenSources()
  })

  // ── Permissions ───────────────────────────────────────────────────────────
  ipcMain.handle(IPC.CHECK_PERMISSIONS, () => {
    return checkPermissions()
  })

  ipcMain.handle(IPC.OPEN_PERMISSIONS, () => {
    if (process.platform === 'darwin') {
      shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture')
    }
  })

  // ── Recording: start ──────────────────────────────────────────────────────
  ipcMain.handle(IPC.START_RECORDING, async (event, payload: StartRecordingPayload) => {
    const skillGoal = payload.skillGoal?.trim()
    if (!skillGoal) {
      throw new Error('请先输入要创建的技能目标')
    }

    const sessionId = generateSessionId(skillGoal)
    await createSessionDirectories(sessionId)
    const sessionDir = getSessionDir(sessionId)
    await mkdir(getSessionAnalysisDir(sessionId), { recursive: true })
    await writeFile(getSessionSkillGoalPath(sessionId), skillGoal, 'utf-8')

    const baseTimestamp = Date.now()
    const eventCollector = new EventCollector(sessionId, baseTimestamp)
    eventCollector.start()

    createSession({
      id: sessionId,
      title: skillGoal,
      startTime: baseTimestamp,
      status: 'recording',
      directoryPath: sessionDir
    })

    activeRecording = { sessionId, baseTimestamp, eventCollector, rendererSender: event.sender }

    // Register screenshot global shortcut
    if (!globalShortcut.isRegistered(SCREENSHOT_SHORTCUT)) {
      globalShortcut.register(SCREENSHOT_SHORTCUT, () => {
        if (activeRecording) {
          captureAndSaveScreenshot(activeRecording).catch(console.error)
        }
      })
    }

    return { sessionId, baseTimestamp }
  })

  // ── Set base timestamp from renderer (after streams are opened) ───────────
  ipcMain.handle('recording:set-base-timestamp', (_event, { sessionId, baseTimestamp }: { sessionId: string; baseTimestamp: number }) => {
    if (activeRecording?.sessionId === sessionId) {
      activeRecording.baseTimestamp = baseTimestamp
      activeRecording.eventCollector['baseTimestamp'] = baseTimestamp
    }
  })

  // ── Recording: stop ───────────────────────────────────────────────────────
  ipcMain.handle(IPC.STOP_RECORDING, async (_event, payload: {
    sessionId: string
    videoBuffer: ArrayBuffer | null
    audioBuffer?: ArrayBuffer | null
    endTimestamp: number
  }) => {
    const { sessionId, videoBuffer, audioBuffer, endTimestamp } = payload

    if (activeRecording?.sessionId === sessionId) {
      await activeRecording.eventCollector.stop()
      activeRecording = null
    }

    // Unregister screenshot shortcut when recording ends
    globalShortcut.unregister(SCREENSHOT_SHORTCUT)

    const result: StopRecordingResult = { sessionId }

    // Save video file (only if present — absent in audio-only mode)
    if (videoBuffer && videoBuffer.byteLength > 0) {
      const videoPath = getSessionVideoPath(sessionId)
      await writeFile(videoPath, Buffer.from(videoBuffer))
      result.videoPath = videoPath
    }

    // Save audio file (if present)
    if (audioBuffer && audioBuffer.byteLength > 0) {
      const audioPath = getSessionAudioPath(sessionId)
      await writeFile(audioPath, Buffer.from(audioBuffer))
      result.audioPath = audioPath
    }

    const session = getSession(sessionId)
    const durationMs = endTimestamp - (session?.startTime ?? endTimestamp)
    updateSessionOnStop(sessionId, endTimestamp, durationMs)

    return result
  })

  ipcMain.handle(IPC.GET_RECORDING_STATUS, () => {
    if (!activeRecording) return null
    return { sessionId: activeRecording.sessionId, baseTimestamp: activeRecording.baseTimestamp }
  })

  ipcMain.handle(IPC.APPEND_RECORDING_EVENT, async (_event, payload: AppendRecordingEventPayload) => {
    if (!activeRecording) {
      throw new Error('No active recording session')
    }

    const relativeMs = Date.now() - activeRecording.baseTimestamp
    let recordingEvent: RecordingEvent
    let screenshotRef: string | undefined

    if (payload.type === 'action') {
      if (payload.captureScreenshot !== false) {
        screenshotRef = await captureActionScreenshot(activeRecording, relativeMs)
      }
      recordingEvent = {
        timestamp: relativeMs,
        type: 'action',
        data: {
          ...payload.data,
          screenshotRef
        }
      }
    } else {
      recordingEvent = {
        timestamp: relativeMs,
        type: 'observation',
        data: payload.data
      }
    }

    activeRecording.eventCollector.appendEvent(recordingEvent)

    const result: AppendRecordingEventResult = { timestamp: relativeMs }
    if (screenshotRef) {
      result.screenshotRef = screenshotRef
    }
    return result
  })

  // ── Analysis ──────────────────────────────────────────────────────────────
  ipcMain.handle(IPC.START_ANALYSIS, async (event, payload: StartAnalysisPayload) => {
    const {
      sessionId,
      llmApiKey,
      whisperApiKey,
      llmBaseUrl,
      whisperBaseUrl,
      funasrApiKey,
      ossAccessKey,
      ossSecretKey,
      ossBucket,
      ossRegion,
      intentLlmApiKey,
      intentLlmBaseUrl,
      deepseekApiKey,
      deepseekBaseUrl,
      textModel,
      visionModel,
      visionBaseUrl
    } = payload
    const session = getSession(sessionId)
    if (!session) throw new Error(`Session ${sessionId} not found`)

    const skillGoal = session.title || (await readSkillGoal(sessionId))

    const sender = event.sender
    updateSessionStatus(sessionId, 'processing')

    runAnalysis({
      sessionId,
      skillGoal,
      durationMs: session.durationMs ?? 0,
      config: {
        llmApiKey,
        whisperApiKey,
        llmBaseUrl,
        whisperBaseUrl,
        funasrApiKey,
        ossAccessKey,
        ossSecretKey,
        ossBucket,
        ossRegion,
        intentLlmApiKey,
        intentLlmBaseUrl,
        deepseekApiKey,
        deepseekBaseUrl,
        textModel,
        visionModel,
        visionBaseUrl
      },
      onProgress: (progress) => {
        if (!sender.isDestroyed()) {
          sender.send(IPC.ANALYSIS_PROGRESS, progress)
        }
      }
    })
      .then(() => {
        updateSessionStatus(sessionId, 'complete')
        if (!sender.isDestroyed()) sender.send(IPC.ANALYSIS_PROGRESS, {
          sessionId, stage: 'complete', message: 'Analysis complete!'
        })
      })
      .catch((err) => {
        updateSessionStatus(sessionId, 'error', err.message)
        if (!sender.isDestroyed()) sender.send(IPC.ANALYSIS_PROGRESS, {
          sessionId, stage: 'error', message: err.message, error: err.message
        })
      })

    return { started: true }
  })

  // ── Sessions ──────────────────────────────────────────────────────────────
  ipcMain.handle(IPC.LIST_SESSIONS, () => listSessions())
  ipcMain.handle(IPC.GET_SESSION, (_event, id: string) => getSession(id))
  ipcMain.handle(IPC.DELETE_SESSION, (_event, id: string) => deleteSession(id))
  ipcMain.handle(IPC.UPDATE_SESSION_TITLE, (_event, { id, title }: { id: string; title: string }) => {
    updateSessionTitle(id, title)
  })

  // ── Timeline ──────────────────────────────────────────────────────────────
  ipcMain.handle(IPC.GET_TIMELINE, async (_event, sessionId: string) => {
    const path = getSessionTimelinePath(sessionId)
    if (!existsSync(path)) return null
    return readFile(path, 'utf-8')
  })

  ipcMain.handle(IPC.SAVE_TIMELINE, async (_event, { sessionId, content }: { sessionId: string; content: string }) => {
    const path = getSessionTimelinePath(sessionId)
    await writeFile(path, content)
  })

  ipcMain.handle(IPC.GET_STORY, async (_event, sessionId: string) => {
    const path = getSessionStoryPath(sessionId)
    if (!existsSync(path)) return null
    return readFile(path, 'utf-8')
  })

  ipcMain.handle(IPC.GET_STORY_SUMMARY, async (_event, sessionId: string) => {
    const path = getSessionStoryPath(sessionId)
    if (!existsSync(path)) return null
    const markdown = await readFile(path, 'utf-8')
    return parseStorySummary(markdown)
  })

  ipcMain.handle(IPC.CREATE_SKILL, async (event, payload: CreateSkillPayload) => {
    const session = getSession(payload.sessionId)
    if (!session) throw new Error(`Session ${payload.sessionId} not found`)

    const skillGoal = session.title || (await readSkillGoal(payload.sessionId))
    const sender = event.sender

    const result = await runSkillCreation({
      sessionId: payload.sessionId,
      skillGoal,
      durationMs: session.durationMs ?? 0,
      config: payload,
      onProgress: (message) => {
        if (!sender.isDestroyed()) {
          sender.send(IPC.ANALYSIS_PROGRESS, {
            sessionId: payload.sessionId,
            stage: 'generating-skill',
            message
          })
        }
      }
    })

    return { skillMd: result.skillMd }
  })

  ipcMain.handle(IPC.GET_DEV_CREDENTIALS, async () => {
    return loadDevCredentials()
  })

  ipcMain.handle(IPC.SAVE_STORY, async (_event, { sessionId, content }: { sessionId: string; content: string }) => {
    const path = getSessionStoryPath(sessionId)
    await writeFile(path, content)
  })

  ipcMain.handle(IPC.GET_SKILL, async (_event, sessionId: string) => {
    const path = getSessionSkillPath(sessionId)
    if (!existsSync(path)) return null
    return readFile(path, 'utf-8')
  })

  ipcMain.handle(IPC.OPEN_SKILL_JSON, async (_event, sessionId: string) => {
    const path = getSessionSkillJsonPath(sessionId)
    if (!existsSync(path)) return false
    await shell.openPath(path)
    return true
  })

  ipcMain.handle(IPC.GET_KEYFRAMES, async (_event, sessionId: string) => {
    const manifestPath = getSessionKeyframesManifestPath(sessionId)
    if (!existsSync(manifestPath)) return []
    const data = await readFile(manifestPath, 'utf-8')
    return JSON.parse(data)
  })

  ipcMain.handle(IPC.GET_SESSION_ASSET, async (_event, payload: { sessionId: string; relativePath: string }) => {
    const assetPath = resolveSessionAssetPath(payload.sessionId, payload.relativePath)
    if (!existsSync(assetPath)) return null

    const data = await readFile(assetPath)
    const mimeType = getMimeTypeForAsset(payload.relativePath)
    return {
      mimeType,
      data: Uint8Array.from(data)
    }
  })

  // ── Shell ─────────────────────────────────────────────────────────────────
  ipcMain.handle(IPC.OPEN_DIRECTORY, (_event, dirPath: string) => {
    shell.openPath(dirPath)
  })
}

// ── Helpers ───────────────────────────────────────────────────────────────────

async function captureAndSaveScreenshot(recording: ActiveRecording): Promise<void> {
  await saveScreenshotKeyframe(recording, {
    filenamePrefix: 'manual',
    triggerType: 'manual',
    relativeMs: Date.now() - recording.baseTimestamp
  })
}

async function captureActionScreenshot(
  recording: ActiveRecording,
  relativeMs: number
): Promise<string | undefined> {
  const filename = await saveScreenshotKeyframe(recording, {
    filenamePrefix: 'action',
    triggerType: 'action',
    relativeMs
  })
  return filename ?? undefined
}

async function saveScreenshotKeyframe(
  recording: ActiveRecording,
  opts: {
    filenamePrefix: 'manual' | 'action'
    triggerType: KeyframeTrigger
    relativeMs: number
  }
): Promise<string | null> {
  const { sessionId, rendererSender } = recording
  const { filenamePrefix, triggerType, relativeMs } = opts

  const keyframesDir = getSessionKeyframesDir(sessionId)
  await mkdir(keyframesDir, { recursive: true })

  const sources = await desktopCapturer.getSources({
    types: ['screen'],
    thumbnailSize: { width: 2560, height: 1600 }
  })

  const screenshot = sources[0]?.thumbnail
  if (!screenshot || screenshot.isEmpty()) {
    console.warn('Screenshot capture: no screen source available')
    return null
  }

  const filename = `${filenamePrefix}_${relativeMs}.jpg`
  const filePath = join(keyframesDir, filename)
  await writeFile(filePath, screenshot.toJPEG(90))

  const manifestPath = getSessionKeyframesManifestPath(sessionId)
  let keyframes: Keyframe[] = []
  if (existsSync(manifestPath)) {
    try {
      keyframes = JSON.parse(await readFile(manifestPath, 'utf-8'))
    } catch { /* ignore parse errors */ }
  }
  keyframes.push({
    filename,
    timestamp: relativeMs,
    diffScore: 1,
    triggerType
  })
  await mkdir(getSessionAnalysisDir(sessionId), { recursive: true })
  await writeFile(manifestPath, JSON.stringify(keyframes, null, 2))

  if (rendererSender && !rendererSender.isDestroyed()) {
    rendererSender.send(IPC.SCREENSHOT_TAKEN, { filename, timestamp: relativeMs })
  }

  return filename
}

function getMimeTypeForAsset(relativePath: string): string {
  const lowerPath = relativePath.toLowerCase()
  if (lowerPath.endsWith('.webm')) {
    return lowerPath.includes('audio') ? 'audio/webm' : 'video/webm'
  }
  if (lowerPath.endsWith('.jpg') || lowerPath.endsWith('.jpeg')) return 'image/jpeg'
  if (lowerPath.endsWith('.png')) return 'image/png'
  if (lowerPath.endsWith('.json')) return 'application/json'
  if (lowerPath.endsWith('.md')) return 'text/markdown'
  return 'application/octet-stream'
}
