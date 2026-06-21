import { readdirSync } from 'fs'
import { readFile, writeFile } from 'fs/promises'
import { existsSync } from 'fs'
import { join } from 'path'
import { extractFrames } from '../processing/frame-extractor'
import { extractIntentKeyframes } from '../processing/intent-frame-extractor'
import { muxSessionMedia } from '../processing/media-muxer'
import { selectKeyframes, writeKeyframesManifest } from '../processing/keyframe-selector'
import { alignStreams } from '../processing/data-aligner'
import { transcribeAudio, saveTranscript } from './whisper-client'
import { extractIntents } from './intent-extractor'
import { describeFrame, saveTimeline, generateStory, saveStory } from './llm-client'
import { selectFramesForAnalysis } from './frame-budget'
import { resolveLlmSettings } from './llm-config-resolver'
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
  getSessionAnalysisDir,
  getSessionFunAsrDir,
  getSessionStoryPath,
  getSessionSkillGoalPath
} from '../storage/file-store'
import type { RecordingEvent, AnalysisProgress, Transcript, AudioIntent } from '@shared/types'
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
  deepseekApiKey?: string
  deepseekBaseUrl?: string
  textModel?: string
  visionModel?: string
  visionBaseUrl?: string
}

type ProgressCallback = (progress: AnalysisProgress) => void

interface RawTranscriptionEntry {
  timestampMs: number
  text: string
}

interface StoryMoment {
  timestampMs: number
  keyframe?: Keyframe
  transcriptTexts: string[]
  rawTranscriptTexts: string[]
  events: RecordingEvent[]
}

interface StorySeed {
  timestampMs: number
  keyframe?: Keyframe
  transcriptText?: string
  rawTranscriptText?: string
  event?: RecordingEvent
}

export async function runAnalysis(opts: {
  sessionId: string
  skillGoal: string
  durationMs: number
  config: AnalysisConfig
  onProgress: ProgressCallback
}): Promise<void> {
  const { sessionId, skillGoal, durationMs, config, onProgress } = opts

  const emit = (stage: AnalysisProgress['stage'], message: string, extra?: Partial<AnalysisProgress>): void => {
    onProgress({ sessionId, stage, message, ...extra })
  }

  // ── Step 1: Load events early so local fallback can always use them ──────
  const eventLogPath = getSessionEventLogPath(sessionId)
  const videoPath = getSessionVideoPath(sessionId)
  const audioPath = getSessionAudioPath(sessionId)
  const keyframesDir = getSessionKeyframesDir(sessionId)
  const hasVideo = existsSync(videoPath)
  let events: RecordingEvent[] = []
  try {
    const lines = (await readFile(eventLogPath, 'utf-8')).split('\n').filter(Boolean)
    events = lines.map((l) => JSON.parse(l) as RecordingEvent)
  } catch {
    // No event log — continue without events
  }

  let transcript: Transcript = { segments: [] }
  let keyframes: Keyframe[] = []
  let intents: AudioIntent[] = []
  const llmSettings = resolveLlmSettings(config)

  if (hasFunAsrConfig(config) && existsSync(audioPath)) {
    try {
      transcript = await transcribeWithFunAsr(audioPath, sessionId, config, {
        artifactDir: getSessionFunAsrDir(sessionId),
        onProgress: (message) => {
          if (message.startsWith('Uploading')) {
            emit('uploading-audio', message)
            return
          }
          emit('transcribing-funasr', message)
        }
      })

      emit('extracting-intents', 'Extracting user intents from transcript...')
      intents = await extractIntents(transcript, llmSettings.intentConfig)

      if (!hasVideo) {
        emit('extracting-frames', 'Audio-only session — using manual screenshots as keyframes.')
        keyframes = loadManualKeyframes(keyframesDir)
      } else if (intents.length === 0) {
        emit('extracting-frames', 'No intent points were extracted, falling back to visual keyframe selection.')
        keyframes = await extractIntentKeyframes(intents, videoPath, keyframesDir, {
          durationMs,
          events,
          fps: 2,
          tempFrameDir: join(getSessionAnalysisDir(sessionId), '_frames_tmp')
        })
      } else {
        emit('extracting-intents', `Extracting ${intents.length} intent-driven keyframes...`, {
          stageCurrent: 0,
          stageTotal: intents.length
        })
        keyframes = await extractIntentKeyframes(intents, videoPath, keyframesDir, {
          durationMs,
          events,
          fps: 2,
          tempFrameDir: join(getSessionAnalysisDir(sessionId), '_frames_tmp')
        })
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'FunASR analysis unavailable.'
      emit('transcribing-funasr', `${message} Falling back to the visual analysis pipeline.`)
      if (!hasVideo) {
        keyframes = loadManualKeyframes(keyframesDir)
        transcript = await transcribeWithWhisper({ audioPath, config, emit })
      } else {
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
    }
  } else {
    if (hasFunAsrConfig(config)) {
      emit('uploading-audio', 'Audio file is missing, falling back to the visual analysis pipeline.')
    } else {
      emit('uploading-audio', 'FunASR or OSS configuration is incomplete, using the visual analysis pipeline.')
    }

    if (!hasVideo) {
      emit('extracting-frames', 'Audio-only session — using manual screenshots as keyframes.')
      keyframes = loadManualKeyframes(keyframesDir)
      if (existsSync(audioPath)) {
        transcript = await transcribeWithWhisper({ audioPath, config, emit })
      }
    } else {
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
  }

  await writeKeyframesManifest(getSessionKeyframesManifestPath(sessionId), keyframes)
  await saveTranscript(getSessionTranscriptPath(sessionId), transcript)

  // ── Step 5: Describe frames (fast model) ─────────────────────────────────
  const frameDescriptions = new Map<string, string>()
  const framesForAnalysis = selectFramesForAnalysis(keyframes, intents, events)

  if (llmSettings.hasVisionLlm && framesForAnalysis.length > 0 && llmSettings.visionConfig) {
    const budgetNote = framesForAnalysis.length < keyframes.length
      ? ` (budget ${framesForAnalysis.length}/${keyframes.length})`
      : ''
    emit('analyzing-frames', `Analyzing ${framesForAnalysis.length} keyframes${budgetNote}...`, {
      stageTotal: framesForAnalysis.length, stageCurrent: 0
    })
    for (let i = 0; i < framesForAnalysis.length; i++) {
      const kf = framesForAnalysis[i]
      const framePath = join(keyframesDir, kf.filename)
      try {
        const description = await describeFrame({
          framePath,
          config: llmSettings.visionConfig
        })
        frameDescriptions.set(kf.filename, description)
      } catch {
        frameDescriptions.set(kf.filename, '关键帧已保存，本地未生成 AI 截图描述。')
      }
      emit('analyzing-frames', `Analyzing frames... (${i + 1}/${framesForAnalysis.length})`, {
        stageCurrent: i + 1, stageTotal: framesForAnalysis.length,
        stageProgress: Math.round(((i + 1) / framesForAnalysis.length) * 100)
      })
    }
  } else {
    emit('analyzing-frames', 'No vision LLM configured, skipping AI frame descriptions.')
  }

  const rawTranscriptionEntries = await loadRawTranscriptionEntries(sessionId)
  const storyMoments = buildStoryMoments({
    keyframes,
    transcript,
    events,
    rawTranscriptionEntries
  })
  const storySignalLines = storyMoments.map((moment, index) =>
    formatStorySignalLine({ moment, frameDescriptions, index })
  )
  const rawTranscriptionLines = rawTranscriptionEntries
    .slice(0, 200)
    .map((entry) => `- ${formatLocalTimestamp(entry.timestampMs)} ${entry.text}`)

  // ── Step 6: Align streams ─────────────────────────────────────────────────
  alignStreams({
    keyframes,
    transcriptSegments: transcript.segments,
    events
  })

  // ── Step 7: Generate raw timeline (always local, no LLM) ─────────────────
  emit('generating-timeline', '正在生成原始流程记录...')
  await writeFile(getSessionSkillGoalPath(sessionId), skillGoal, 'utf-8')

  const timelineMarkdown = buildRawTimeline({
    skillGoal,
    sessionId,
    durationMs,
    keyframes,
    transcript,
    events,
    frameDescriptions,
    storyMoments
  })
  await saveTimeline(getSessionTimelinePath(sessionId), timelineMarkdown)

  // ── Step 8: Generate story.md (only when text LLM configured) ────────────
  if (llmSettings.hasTextLlm && storySignalLines.length > 0 && llmSettings.textConfig) {
    emit('generating-story', '正在理解流程并生成 story.md...')
    try {
      const storyMarkdown = await generateStory({
        skillGoal,
        durationMs,
        storySignalLines,
        rawTranscriptionLines,
        config: llmSettings.textConfig
      })
      await saveStory(getSessionStoryPath(sessionId), storyMarkdown)
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Story generation failed'
      emit('generating-story', `story.md 生成失败：${message}`)
    }
  } else {
    emit('generating-story', '未配置文本模型，跳过 story.md 生成')
  }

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

function loadManualKeyframes(keyframesDir: string): Keyframe[] {
  if (!existsSync(keyframesDir)) return []
  return readdirSync(keyframesDir)
    .filter((f) => f.startsWith('manual_') && f.endsWith('.jpg'))
    .sort()
    .map((filename) => {
      const relativeMs = parseInt(filename.replace('manual_', '').replace('.jpg', ''), 10)
      return {
        filename,
        timestamp: isNaN(relativeMs) ? 0 : relativeMs,
        diffScore: 1,
        triggerType: 'manual' as const
      }
    })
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

async function loadRawTranscriptionEntries(sessionId: string): Promise<RawTranscriptionEntry[]> {
  const rawPath = join(getSessionFunAsrDir(sessionId), 'transcription-raw.json')
  if (!existsSync(rawPath)) {
    return []
  }

  try {
    const raw = JSON.parse(await readFile(rawPath, 'utf-8')) as unknown
    return extractRawTranscriptionEntries(raw)
  } catch {
    return []
  }
}

function extractRawTranscriptionEntries(value: unknown): RawTranscriptionEntry[] {
  const entries: RawTranscriptionEntry[] = []
  const seen = new Set<string>()

  const visit = (node: unknown, parentKey?: string): void => {
    if (Array.isArray(node)) {
      node.forEach((item) => visit(item, parentKey))
      return
    }

    if (!node || typeof node !== 'object') {
      return
    }

    const record = node as Record<string, unknown>
    const text = typeof record.text === 'string' ? record.text.trim() : ''
    const timestampMs = toFiniteNumber(record.begin_time) ?? toFiniteNumber(record.start_time) ?? toFiniteNumber(record.start)

    if (text && timestampMs !== null && parentKey !== 'words') {
      const key = `${timestampMs}:${text}`
      if (!seen.has(key)) {
        seen.add(key)
        entries.push({ timestampMs, text })
      }
    }

    Object.entries(record).forEach(([key, child]) => {
      if (key === 'words') {
        return
      }
      visit(child, key)
    })
  }

  visit(value)
  return entries.sort((left, right) => left.timestampMs - right.timestampMs)
}

function buildStoryMoments(opts: {
  keyframes: Keyframe[]
  transcript: Transcript
  events: RecordingEvent[]
  rawTranscriptionEntries: RawTranscriptionEntry[]
}): StoryMoment[] {
  const { keyframes, transcript, events, rawTranscriptionEntries } = opts
  const seeds: StorySeed[] = [
    ...keyframes.map((keyframe) => ({ timestampMs: keyframe.timestamp, keyframe })),
    ...transcript.segments.map((segment) => ({ timestampMs: segment.startTime, transcriptText: segment.text })),
    ...rawTranscriptionEntries.map((entry) => ({ timestampMs: entry.timestampMs, rawTranscriptText: entry.text })),
    ...events.map((event) => ({ timestampMs: event.timestamp, event }))
  ].sort((left, right) => left.timestampMs - right.timestampMs)

  const moments: StoryMoment[] = []

  for (const seed of seeds) {
    const current = moments[moments.length - 1]
    const shouldStartNewMoment = !current || seed.timestampMs - current.timestampMs > 3_500

    if (shouldStartNewMoment) {
      moments.push({
        timestampMs: seed.timestampMs,
        keyframe: seed.keyframe,
        transcriptTexts: seed.transcriptText ? [seed.transcriptText] : [],
        rawTranscriptTexts: seed.rawTranscriptText ? [seed.rawTranscriptText] : [],
        events: seed.event ? [seed.event] : []
      })
      continue
    }

    if (!current.keyframe && seed.keyframe) {
      current.keyframe = seed.keyframe
    }
    if (seed.transcriptText) {
      pushUniqueText(current.transcriptTexts, seed.transcriptText)
    }
    if (seed.rawTranscriptText) {
      pushUniqueText(current.rawTranscriptTexts, seed.rawTranscriptText)
    }
    if (seed.event) {
      pushUniqueEvent(current.events, seed.event)
    }
  }

  return moments.filter((moment) =>
    Boolean(moment.keyframe) ||
    moment.transcriptTexts.length > 0 ||
    moment.rawTranscriptTexts.length > 0 ||
    moment.events.length > 0
  )
}

function formatStorySignalLine(opts: {
  moment: StoryMoment
  frameDescriptions: Map<string, string>
  index: number
}): string {
  const { moment, frameDescriptions, index } = opts
  const parts = [`[${index + 1}] T=${formatLocalTimestamp(moment.timestampMs)}`]
  const screenshot = moment.keyframe?.filename
  const screenshotDescription = screenshot ? frameDescriptions.get(screenshot) : ''
  const eventText = moment.events.map(formatDetailedEventSummary).join('；')
  const appName = extractStoryApp(moment.events)
  const url = extractStoryUrl(moment.events)
  const narration = buildStoryNarration(moment)
  const rawOnlyNarration = buildRawSupplementNarration(moment)

  if (screenshot) parts.push(`Screenshot=${screenshot}`)
  if (screenshotDescription) parts.push(`Screen=${truncateText(screenshotDescription, 160)}`)
  if (narration) parts.push(`Narration="${truncateText(narration, 180)}"`)
  if (rawOnlyNarration) parts.push(`RawSupplement="${truncateText(rawOnlyNarration, 180)}"`)
  if (eventText) parts.push(`Events=${truncateText(eventText, 200)}`)
  if (appName) parts.push(`App=${appName}`)
  if (url) parts.push(`URL=${url}`)

  return parts.join(' | ')
}

function buildStoryNarration(moment: StoryMoment): string {
  const texts = [
    ...moment.transcriptTexts,
    ...moment.rawTranscriptTexts.filter((text) => !moment.transcriptTexts.includes(text))
  ]
  return mergeNarrationParts(texts)
}

function buildRawSupplementNarration(moment: StoryMoment): string {
  return mergeNarrationParts(
    moment.rawTranscriptTexts.filter((text) => !moment.transcriptTexts.includes(text))
  )
}

function normalizeNarrationText(value: string): string {
  return value
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[;；]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[，。；、\s]+/, '')
    .replace(/[，。；、\s]+$/, '')
    .trim()
}

function mergeNarrationParts(parts: string[]): string {
  const normalizedParts = parts
    .map(normalizeNarrationText)
    .filter(Boolean)

  if (normalizedParts.length === 0) {
    return ''
  }

  const hasInformativePart = normalizedParts.some((part) => isInformativeNarrationPart(part))
  const filteredParts = normalizedParts.filter((part) => {
    if (!hasInformativePart) {
      return true
    }
    return !isLowSignalNarrationPart(part)
  })

  const partsToUse = filteredParts.length > 0 ? filteredParts : normalizedParts
  return partsToUse.reduce((combined, part) => {
    if (!combined) {
      return part
    }

    if (/^(然后|接着|随后|再|再去|顺便|同时|最后|接下来)/.test(part)) {
      return `${combined}，${part}`
    }

    if (/[。！？]$/.test(combined)) {
      return `${combined}${part}`
    }

    return `${combined}，${part}`
  }, '')
}

function isInformativeNarrationPart(value: string): boolean {
  const compact = value.replace(/[\s，。；、,.!?"']/g, '')
  return compact.length >= 4 || /(点击|打开|进入|下载|导出|复制|粘贴|选择|填写|搜索|截图|切换|保存|提交|上传|删除|新建|关闭|表格|Excel|页面|文件)/i.test(value)
}

function isLowSignalNarrationPart(value: string): boolean {
  const compact = value.replace(/[\s，。；、,.!?"']/g, '')
  return /^(嗯|啊|额|呃|哦|喔|对|好|好的|然后|接着|这个|那个|就是|再|还|我还|然后我还|顺便|对对|然后呢|再然后)$/.test(compact)
}

function formatDetailedEventSummary(event: RecordingEvent): string {
  if (event.type === 'url-change') {
    return `页面切换到 ${truncateText(event.data.title || event.data.url, 80)} (${event.data.url})`
  }
  if (event.type === 'window-change') {
    return `切换到应用 ${truncateText(event.data.appName || event.data.windowTitle, 80)}`
  }
  if (event.type === 'action') {
    const parts = [`执行 ${event.data.actionType} → ${truncateText(event.data.target, 80)}`]
    if (event.data.result) {
      parts.push(`结果 ${truncateText(event.data.result, 80)}`)
    }
    if (event.data.screenshotRef) {
      parts.push(`截图 ${event.data.screenshotRef}`)
    }
    return parts.join('，')
  }
  if (event.type === 'observation') {
    return `观察 ${truncateText(event.data.content, 120)}`
  }
  return `文件事件 ${truncateText(event.data.filename, 80)}`
}

function extractStoryUrl(events: RecordingEvent[]): string {
  const urlEvent = [...events].reverse().find((event) => event.type === 'url-change')
  return urlEvent?.type === 'url-change' ? urlEvent.data.url : ''
}

function extractStoryApp(events: RecordingEvent[]): string {
  const windowEvent = [...events].reverse().find((event) => event.type === 'window-change')
  return windowEvent?.type === 'window-change' ? windowEvent.data.appName : ''
}

function pushUniqueText(target: string[], value: string): void {
  if (!target.includes(value)) {
    target.push(value)
  }
}

function pushUniqueEvent(target: RecordingEvent[], value: RecordingEvent): void {
  const serialized = JSON.stringify(value)
  if (!target.some((event) => JSON.stringify(event) === serialized)) {
    target.push(value)
  }
}

function truncateText(value: string, maxLength: number): string {
  return value.length > maxLength ? `${value.slice(0, maxLength - 1)}…` : value
}

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value
  }
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

function buildRawTimeline(opts: {
  skillGoal: string
  sessionId: string
  durationMs: number
  keyframes: Keyframe[]
  transcript: Transcript
  events: RecordingEvent[]
  frameDescriptions: Map<string, string>
  storyMoments: StoryMoment[]
}): string {
  const { skillGoal, sessionId, durationMs, keyframes, transcript, events, frameDescriptions, storyMoments } = opts
  const generatedAt = new Date().toISOString()
  const lines: string[] = []

  lines.push('# 原始流程记录')
  lines.push('')
  lines.push(`> 会话 ID：${sessionId} | 录制时长：${formatLocalDuration(durationMs)} | 生成时间：${generatedAt}`)
  lines.push('')

  lines.push('## 技能目标')
  lines.push('')
  lines.push(skillGoal || '（未填写）')
  lines.push('')

  lines.push('## 录制概览')
  lines.push(`- 关键帧：${keyframes.length} 张`)
  lines.push(`- 结构化事件：${events.length} 条`)
  lines.push(`- 转写片段：${transcript.segments.length} 段`)
  lines.push(`- 时间线节点：${storyMoments.length} 个`)
  lines.push('- 说明：本文档为本地原始记录，包含完整引用与操作轨迹，供后续 AI 生成 story.md 与 Skill。')
  lines.push('')

  if (keyframes.length > 0) {
    lines.push('## 关键帧索引')
    keyframes.forEach((kf, index) => {
      const desc = frameDescriptions.get(kf.filename)
      lines.push(`### ${formatLocalTimestamp(kf.timestamp)} — 帧 ${index + 1}`)
      lines.push(`- 文件：\`analysis/keyframes/${kf.filename}\``)
      lines.push(`- 触发：${kf.triggerType}`)
      if (desc) lines.push(`- AI 描述：${desc}`)
      lines.push('')
    })
  }

  if (events.length > 0) {
    lines.push('## 完整事件日志')
    events.forEach((event) => {
      lines.push(`- ${formatLocalTimestamp(event.timestamp)} ${formatDetailedEventSummary(event)}`)
    })
    lines.push('')
  }

  if (transcript.segments.length > 0) {
    lines.push('## 完整转写')
    transcript.segments.forEach((segment) => {
      lines.push(`- ${formatLocalTimestamp(segment.startTime)} ${segment.text}`)
    })
    lines.push('')
  }

  if (storyMoments.length > 0) {
    lines.push('## 时间线（按节点合并）')
    storyMoments.forEach((moment, index) => {
      lines.push(`### 节点 ${index + 1} — ${formatLocalTimestamp(moment.timestampMs)}`)
      if (moment.keyframe) {
        lines.push(`- 截图：\`analysis/keyframes/${moment.keyframe.filename}\``)
      }
      const narration = buildStoryNarration(moment)
      if (narration) lines.push(`- 语音：${narration}`)
      if (moment.events.length > 0) {
        lines.push(`- 事件：${moment.events.map(formatDetailedEventSummary).join('；')}`)
      }
      lines.push('')
    })
  }

  lines.push('## 素材与文件引用')
  lines.push('- `recording.webm` — 录屏视频')
  lines.push('- `audio.webm` — 麦克风音频')
  lines.push('- `combined.webm` — 合成回放（如已生成）')
  lines.push('- `events.jsonl` — 结构化事件日志')
  lines.push('- `analysis/transcript.json` — 转写结果')
  lines.push('- `analysis/keyframes.json` — 关键帧清单')
  lines.push('- `analysis/keyframes/*.jpg` — 关键帧截图')
  lines.push('- `analysis/timeline.md` — 本文档')
  lines.push('- `analysis/story.md` — 流程理解（需 AI 配置）')
  lines.push('- `analysis/skill.md` — 可执行 Skill（用户触发创作）')
  lines.push('- `analysis/funasr/` — FunASR 调试产物（如适用）')

  return lines.join('\n')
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
