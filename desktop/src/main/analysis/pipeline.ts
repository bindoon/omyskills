import { readFile } from 'fs/promises'
import { join } from 'path'
import { extractFrames } from '../processing/frame-extractor'
import { selectKeyframes, writeKeyframesManifest } from '../processing/keyframe-selector'
import { alignStreams } from '../processing/data-aligner'
import { transcribeAudio, saveTranscript } from './whisper-client'
import { describeFrame, generateTimeline, saveTimeline } from './llm-client'
import {
  getSessionVideoPath,
  getSessionAudioPath,
  getSessionEventLogPath,
  getSessionKeyframesDir,
  getSessionKeyframesManifestPath,
  getSessionTranscriptPath,
  getSessionTimelinePath,
  getSessionAnalysisDir
} from '../storage/file-store'
import type { RecordingEvent, AnalysisProgress, Transcript } from '@shared/types'

export interface AnalysisConfig {
  llmApiKey: string
  whisperApiKey: string
  llmBaseUrl?: string
  whisperBaseUrl?: string
}

type ProgressCallback = (progress: AnalysisProgress) => void

export async function runAnalysis(opts: {
  sessionId: string
  sessionTitle: string
  durationMs: number
  config: AnalysisConfig
  onProgress: ProgressCallback
}): Promise<void> {
  const { sessionId, sessionTitle, durationMs, config, onProgress } = opts

  const emit = (stage: AnalysisProgress['stage'], message: string, extra?: Partial<AnalysisProgress>): void => {
    onProgress({ sessionId, stage, message, ...extra })
  }

  // ── Step 1: Extract frames ────────────────────────────────────────────────
  emit('extracting-frames', 'Extracting frames from video...')
  const videoPath = getSessionVideoPath(sessionId)
  const tmpFrameDir = join(getSessionAnalysisDir(sessionId), '_frames_tmp')
  const { frameCount } = await extractFrames({
    inputPath: videoPath,
    outputDir: tmpFrameDir,
    fps: 2
  })

  // ── Step 2: Load events ───────────────────────────────────────────────────
  const eventLogPath = getSessionEventLogPath(sessionId)
  let events: RecordingEvent[] = []
  try {
    const lines = (await readFile(eventLogPath, 'utf-8')).split('\n').filter(Boolean)
    events = lines.map((l) => JSON.parse(l) as RecordingEvent)
  } catch {
    // No event log — analysis continues without events
  }

  // ── Step 3: Select keyframes ──────────────────────────────────────────────
  emit('selecting-keyframes', `Selecting keyframes from ${frameCount} frames...`)
  const keyframesDir = getSessionKeyframesDir(sessionId)
  const { keyframes } = await selectKeyframes({
    frameDir: tmpFrameDir,
    outputDir: keyframesDir,
    fps: 2,
    durationMs,
    events
  })
  await writeKeyframesManifest(getSessionKeyframesManifestPath(sessionId), keyframes)

  // ── Step 4: Transcribe audio ──────────────────────────────────────────────
  let transcript: Transcript = { segments: [] }
  const audioPath = getSessionAudioPath(sessionId)
  try {
    emit('transcribing-audio', 'Transcribing audio...')
    transcript = await transcribeAudio(audioPath, {
      apiKey: config.whisperApiKey,
      baseUrl: config.whisperBaseUrl
    }, 0)
    await saveTranscript(getSessionTranscriptPath(sessionId), transcript)
  } catch {
    emit('transcribing-audio', 'No audio or transcription unavailable, continuing...')
  }

  // ── Step 5: Describe frames (fast model) ─────────────────────────────────
  emit('analyzing-frames', `Analyzing ${keyframes.length} keyframes...`, {
    stageTotal: keyframes.length, stageCurrent: 0
  })
  const frameDescriptions = new Map<string, string>()
  for (let i = 0; i < keyframes.length; i++) {
    const kf = keyframes[i]
    const framePath = join(keyframesDir, kf.filename)
    const description = await describeFrame({
      framePath,
      config: {
        apiKey: config.llmApiKey,
        baseUrl: config.llmBaseUrl
      }
    })
    frameDescriptions.set(kf.filename, description)
    emit('analyzing-frames', `Analyzing frames... (${i + 1}/${keyframes.length})`, {
      stageCurrent: i + 1, stageTotal: keyframes.length,
      stageProgress: Math.round(((i + 1) / keyframes.length) * 100)
    })
  }

  // ── Step 6: Align streams ─────────────────────────────────────────────────
  const aligned = alignStreams({
    keyframes,
    transcriptSegments: transcript.segments,
    events
  })

  // ── Step 7: Generate timeline (strong model) ─────────────────────────────
  emit('generating-timeline', 'Generating timeline document...')
  const timelineMarkdown = await generateTimeline({
    sessionTitle,
    entries: aligned,
    frameDescriptions,
    keyframesDir,
    config: {
      apiKey: config.llmApiKey,
      baseUrl: config.llmBaseUrl
    }
  })

  await saveTimeline(getSessionTimelinePath(sessionId), timelineMarkdown)

  emit('complete', 'Analysis complete!')
}
