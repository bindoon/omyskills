import { readFile } from 'fs/promises'
import { existsSync } from 'fs'
import { join } from 'path'
import { extractFrames } from '../processing/frame-extractor'
import { extractIntentKeyframes } from '../processing/intent-frame-extractor'
import { muxSessionMedia } from '../processing/media-muxer'
import { selectKeyframes, writeKeyframesManifest } from '../processing/keyframe-selector'
import { alignStreams } from '../processing/data-aligner'
import { transcribeAudio, saveTranscript } from './whisper-client'
import { extractIntents } from './intent-extractor'
import { describeFrame, generateTimeline, saveTimeline } from './llm-client'
import { transcribeWithFunAsr } from './funasr-client'
import {
  getSessionCombinedMediaPath,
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
import type { Keyframe } from '@shared/types'

export interface AnalysisConfig {
  llmApiKey: string
  whisperApiKey: string
  llmBaseUrl?: string
  whisperBaseUrl?: string
  funasrApiKey?: string
  ossAccessKey?: string
  ossSecretKey?: string
  ossBucket?: string
  ossRegion?: string
  intentLlmApiKey?: string
  intentLlmBaseUrl?: string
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

  // ── Step 1: Load events early so local fallback can always use them ──────
  const eventLogPath = getSessionEventLogPath(sessionId)
  const videoPath = getSessionVideoPath(sessionId)
  const audioPath = getSessionAudioPath(sessionId)
  const keyframesDir = getSessionKeyframesDir(sessionId)
  let events: RecordingEvent[] = []
  try {
    const lines = (await readFile(eventLogPath, 'utf-8')).split('\n').filter(Boolean)
    events = lines.map((l) => JSON.parse(l) as RecordingEvent)
  } catch {
    // No event log — continue without events
  }

  let transcript: Transcript = { segments: [] }
  let keyframes: Keyframe[] = []

  if (hasFunAsrConfig(config) && existsSync(audioPath)) {
    try {
      transcript = await transcribeWithFunAsr(audioPath, sessionId, config, (message) => {
        if (message.startsWith('Uploading')) {
          emit('uploading-audio', message)
          return
        }
        emit('transcribing-funasr', message)
      })

      emit('extracting-intents', 'Extracting user intents from transcript...')
      const intents = await extractIntents(transcript, config)

      if (intents.length === 0) {
        emit('extracting-frames', 'No intent points were extracted, falling back to visual keyframe selection.')
      } else {
        emit('extracting-intents', `Extracting ${intents.length} intent-driven keyframes...`, {
          stageCurrent: 0,
          stageTotal: intents.length
        })
      }

      keyframes = await extractIntentKeyframes(intents, videoPath, keyframesDir, {
        durationMs,
        events,
        fps: 2,
        tempFrameDir: join(getSessionAnalysisDir(sessionId), '_frames_tmp')
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : 'FunASR analysis unavailable.'
      emit('transcribing-funasr', `${message} Falling back to the visual analysis pipeline.`)
      const fallbackResult = await runVisualFallbackAnalysis({
        sessionId,
        durationMs,
        config,
        events,
        emit,
        videoPath,
        audioPath,
        keyframesDir
      })
      keyframes = fallbackResult.keyframes
      transcript = fallbackResult.transcript
    }
  } else {
    if (hasFunAsrConfig(config)) {
      emit('uploading-audio', 'Audio file is missing, falling back to the visual analysis pipeline.')
    } else {
      emit('uploading-audio', 'FunASR or OSS configuration is incomplete, using the visual analysis pipeline.')
    }

    const fallbackResult = await runVisualFallbackAnalysis({
      sessionId,
      durationMs,
      config,
      events,
      emit,
      videoPath,
      audioPath,
      keyframesDir
    })
    keyframes = fallbackResult.keyframes
    transcript = fallbackResult.transcript
  }

  await writeKeyframesManifest(getSessionKeyframesManifestPath(sessionId), keyframes)
  await saveTranscript(getSessionTranscriptPath(sessionId), transcript)

  // ── Step 5: Describe frames (fast model) ─────────────────────────────────
  const frameDescriptions = new Map<string, string>()
  if (config.llmApiKey && keyframes.length > 0) {
    emit('analyzing-frames', `Analyzing ${keyframes.length} keyframes...`, {
      stageTotal: keyframes.length, stageCurrent: 0
    })
    for (let i = 0; i < keyframes.length; i++) {
      const kf = keyframes[i]
      const framePath = join(keyframesDir, kf.filename)
      try {
        const description = await describeFrame({
          framePath,
          config: {
            apiKey: config.llmApiKey,
            baseUrl: config.llmBaseUrl
          }
        })
        frameDescriptions.set(kf.filename, description)
      } catch {
        frameDescriptions.set(kf.filename, '关键帧已保存，本地未生成 AI 截图描述。')
      }
      emit('analyzing-frames', `Analyzing frames... (${i + 1}/${keyframes.length})`, {
        stageCurrent: i + 1, stageTotal: keyframes.length,
        stageProgress: Math.round(((i + 1) / keyframes.length) * 100)
      })
    }
  } else {
    emit('analyzing-frames', 'No LLM token configured, skipping AI frame descriptions.')
  }

  // ── Step 6: Align streams ─────────────────────────────────────────────────
  const aligned = alignStreams({
    keyframes,
    transcriptSegments: transcript.segments,
    events
  })

  // ── Step 7: Generate timeline (strong model) ─────────────────────────────
  emit('generating-timeline', 'Generating timeline document...')
  let timelineMarkdown: string
  if (config.llmApiKey && aligned.length > 0) {
    try {
      timelineMarkdown = await generateTimeline({
        sessionTitle,
        entries: aligned,
        frameDescriptions,
        keyframesDir,
        config: {
          apiKey: config.llmApiKey,
          baseUrl: config.llmBaseUrl
        }
      })
    } catch {
      timelineMarkdown = buildLocalTimeline({ sessionTitle, durationMs, keyframes, transcript, events })
    }
  } else {
    timelineMarkdown = buildLocalTimeline({ sessionTitle, durationMs, keyframes, transcript, events })
  }

  await saveTimeline(getSessionTimelinePath(sessionId), timelineMarkdown)

  if (existsSync(videoPath) && existsSync(audioPath)) {
    emit('generating-timeline', 'Combining video and audio for playback...')
    try {
      await muxSessionMedia({
        videoPath,
        audioPath,
        outputPath: getSessionCombinedMediaPath(sessionId)
      })
    } catch {
      emit('generating-timeline', 'Combined playback file unavailable, falling back to separate media files.')
    }
  }

  emit('complete', 'Analysis complete!')
}

function hasFunAsrConfig(config: AnalysisConfig): boolean {
  return Boolean(
    config.funasrApiKey &&
    config.ossAccessKey &&
    config.ossSecretKey &&
    config.ossBucket &&
    config.ossRegion
  )
}

async function runVisualFallbackAnalysis(opts: {
  sessionId: string
  durationMs: number
  config: AnalysisConfig
  events: RecordingEvent[]
  emit: (stage: AnalysisProgress['stage'], message: string, extra?: Partial<AnalysisProgress>) => void
  videoPath: string
  audioPath: string
  keyframesDir: string
}): Promise<{ keyframes: Keyframe[]; transcript: Transcript }> {
  const { sessionId, durationMs, config, events, emit, videoPath, audioPath, keyframesDir } = opts
  const keyframes = await extractVisualKeyframes({
    sessionId,
    durationMs,
    events,
    emit,
    videoPath,
    keyframesDir
  })
  const transcript = await transcribeWithWhisper({ audioPath, config, emit })
  return { keyframes, transcript }
}

async function extractVisualKeyframes(opts: {
  sessionId: string
  durationMs: number
  events: RecordingEvent[]
  emit: (stage: AnalysisProgress['stage'], message: string, extra?: Partial<AnalysisProgress>) => void
  videoPath: string
  keyframesDir: string
}): Promise<Keyframe[]> {
  const { sessionId, durationMs, events, emit, videoPath, keyframesDir } = opts
  const tmpFrameDir = join(getSessionAnalysisDir(sessionId), '_frames_tmp')

  try {
    emit('extracting-frames', 'Extracting frames from video...')
    const extractResult = await extractFrames({
      inputPath: videoPath,
      outputDir: tmpFrameDir,
      fps: 2
    })

    emit('selecting-keyframes', `Selecting keyframes from ${extractResult.frameCount} frames...`)
    const selectionResult = await selectKeyframes({
      frameDir: extractResult.frameDir,
      outputDir: keyframesDir,
      fps: 2,
      durationMs,
      events
    })
    return selectionResult.keyframes
  } catch (error) {
    emit('extracting-frames', error instanceof Error ? error.message : 'Frame extraction unavailable, continuing with local data...')
    return []
  }
}

async function transcribeWithWhisper(opts: {
  audioPath: string
  config: AnalysisConfig
  emit: (stage: AnalysisProgress['stage'], message: string, extra?: Partial<AnalysisProgress>) => void
}): Promise<Transcript> {
  const { audioPath, config, emit } = opts

  if (existsSync(audioPath) && config.whisperApiKey) {
    emit('transcribing-audio', 'Transcribing audio...')
    try {
      return await transcribeAudio(audioPath, {
        apiKey: config.whisperApiKey,
        baseUrl: config.whisperBaseUrl
      }, 0)
    } catch {
      emit('transcribing-audio', 'Audio saved locally, but transcription is unavailable right now.')
      return { segments: [] }
    }
  }

  emit('transcribing-audio', 'No Whisper token or audio unavailable, skipping cloud transcription.')
  return { segments: [] }
}

function buildLocalTimeline(opts: {
  sessionTitle: string
  durationMs: number
  keyframes: Keyframe[]
  transcript: Transcript
  events: RecordingEvent[]
}): string {
  const { sessionTitle, durationMs, keyframes, transcript, events } = opts
  const lines: string[] = []

  lines.push(`# 流程时间线：${sessionTitle || '未命名录制'}`)
  lines.push('')
  lines.push('## 本地分析概览')
  lines.push(`- 录制时长：${formatLocalDuration(durationMs)}`)
  lines.push(`- 关键帧数量：${keyframes.length}`)
  lines.push(`- 事件数量：${events.length}`)
  lines.push(`- 转写片段：${transcript.segments.length}`)
  lines.push('- 说明：当前文档由本地数据自动生成，未使用云端大模型总结。')
  lines.push('')

  lines.push('## 时间线')
  if (keyframes.length === 0 && events.length === 0 && transcript.segments.length === 0) {
    lines.push('- 没有提取到关键帧、事件或转写内容，但原始录屏文件已保存。')
  } else {
    keyframes.slice(0, 30).forEach((keyframe, index) => {
      lines.push(`### ${formatLocalTimestamp(keyframe.timestamp)} — 步骤 ${index + 1}`)
      lines.push(`- 截图：${keyframe.filename}`)
      lines.push(`- 触发原因：${keyframe.triggerType}`)

      const relatedEvents = events.filter((event) => Math.abs(event.timestamp - keyframe.timestamp) <= 3000)
      const relatedTranscript = transcript.segments.filter(
        (segment) => segment.startTime <= keyframe.timestamp + 3000 && segment.endTime >= keyframe.timestamp - 3000
      )

      if (relatedEvents.length > 0) {
        lines.push(`- 上下文事件：${relatedEvents.slice(0, 3).map(formatEventSummary).join('；')}`)
      }

      if (relatedTranscript.length > 0) {
        lines.push(`- 语音：${relatedTranscript.slice(0, 2).map((segment) => segment.text).join(' ')}`)
      }

      lines.push('')
    })

    if (events.length > 0) {
      lines.push('## 事件日志摘录')
      events.slice(0, 20).forEach((event) => {
        lines.push(`- ${formatLocalTimestamp(event.timestamp)} ${formatEventSummary(event)}`)
      })
      lines.push('')
    }

    if (transcript.segments.length > 0) {
      lines.push('## 转写摘录')
      transcript.segments.slice(0, 20).forEach((segment) => {
        lines.push(`- ${formatLocalTimestamp(segment.startTime)} ${segment.text}`)
      })
      lines.push('')
    }
  }

  lines.push('## 原始素材')
  lines.push('- 回放文件：combined.webm（如果已生成）')
  lines.push('- 录屏视频：recording.webm')
  lines.push('- 麦克风音频：audio.webm（如果录制到了音频）')
  lines.push('- 事件日志：events.jsonl')
  lines.push('- 转写结果：analysis/transcript.json')
  lines.push('- 时间线：analysis/timeline.md')

  return lines.join('\n')
}

function formatEventSummary(event: RecordingEvent): string {
  if (event.type === 'url-change') {
    return `页面切换到 ${(event.data.title || event.data.url).slice(0, 80)}`
  }
  if (event.type === 'window-change') {
    return `切换到应用 ${(event.data.appName || event.data.windowTitle).slice(0, 80)}`
  }
  return `文件事件 ${event.data.filename}`
}

function formatLocalTimestamp(ms: number): string {
  const totalSec = Math.floor(ms / 1000)
  const h = Math.floor(totalSec / 3600)
  const m = Math.floor((totalSec % 3600) / 60)
  const s = totalSec % 60
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

function formatLocalDuration(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(totalSec / 3600)
  const m = Math.floor((totalSec % 3600) / 60)
  const s = totalSec % 60
  if (h > 0) return `${h}小时${m}分${s}秒`
  return `${m}分${s}秒`
}
