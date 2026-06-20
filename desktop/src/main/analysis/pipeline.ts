import { readdirSync } from 'fs'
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
import { describeFrame, generateTimeline, saveTimeline, generateStory, saveStory, generateSkill, saveSkill, saveSkillSpec, buildLocalSkill } from './llm-client'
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
  getSessionSkillPath,
  getSessionSkillJsonPath
} from '../storage/file-store'
import type { RecordingEvent, AnalysisProgress, Transcript, AudioIntent, SkillSpec } from '@shared/types'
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
  const aligned = alignStreams({
    keyframes,
    transcriptSegments: transcript.segments,
    events
  })

  // ── Step 7: Generate timeline (strong model) ─────────────────────────────
  emit('generating-timeline', 'Generating timeline document...')
  let timelineMarkdown: string
  if (llmSettings.hasTextLlm && aligned.length > 0 && llmSettings.textConfig) {
    try {
      timelineMarkdown = await generateTimeline({
        sessionTitle,
        entries: aligned,
        frameDescriptions,
        keyframesDir,
        config: llmSettings.textConfig
      })
    } catch {
      timelineMarkdown = buildLocalTimeline({ sessionTitle, durationMs, keyframes, transcript, events })
    }
  } else {
    timelineMarkdown = buildLocalTimeline({ sessionTitle, durationMs, keyframes, transcript, events })
  }

  await saveTimeline(getSessionTimelinePath(sessionId), timelineMarkdown)

  // ── Step 8: Generate story.md (Skill-generation narrative) ───────────────
  emit('generating-timeline', 'Generating workflow story document...')
  let storyMarkdown: string
  if (llmSettings.hasTextLlm && storySignalLines.length > 0 && llmSettings.textConfig) {
    try {
      storyMarkdown = await generateStory({
        sessionTitle,
        durationMs,
        storySignalLines,
        rawTranscriptionLines,
        config: llmSettings.textConfig
      })
    } catch {
      storyMarkdown = buildLocalStory({ sessionTitle, durationMs, storyMoments })
    }
  } else {
    storyMarkdown = buildLocalStory({ sessionTitle, durationMs, storyMoments })
  }
  await saveStory(getSessionStoryPath(sessionId), storyMarkdown)

  // ── Step 9: Generate skill.md + skill.json ───────────────────────────────
  emit('generating-timeline', 'Generating executable Skill spec...')
  const availableScreenshots = framesForAnalysis.map((kf) => kf.filename)
  let skillResult: { skillMd: string; skillSpec: SkillSpec }
  if (llmSettings.hasTextLlm && storySignalLines.length > 0 && llmSettings.textConfig) {
    try {
      skillResult = await generateSkill({
        sessionTitle,
        durationMs,
        storyMarkdown,
        storySignalLines,
        availableScreenshots,
        config: llmSettings.textConfig
      })
    } catch {
      skillResult = buildLocalSkill({
        sessionTitle,
        durationMs,
        storySignalLines,
        availableScreenshots
      })
    }
  } else {
    skillResult = buildLocalSkill({
      sessionTitle,
      durationMs,
      storySignalLines,
      availableScreenshots
    })
  }
  await saveSkill(getSessionSkillPath(sessionId), skillResult.skillMd)
  await saveSkillSpec(getSessionSkillJsonPath(sessionId), skillResult.skillSpec)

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

function buildLocalStory(opts: {
  sessionTitle: string
  durationMs: number
  storyMoments: StoryMoment[]
}): string {
  const { sessionTitle, durationMs, storyMoments } = opts
  const generatedAt = new Date().toISOString().slice(0, 10)
  const durationLabel = formatLocalDuration(durationMs)
  const lines: string[] = []

  lines.push(`# 操作流程：${sessionTitle || '未命名录制'}`)
  lines.push('')
  lines.push(`> 录制时长：${durationLabel} | 步骤数：${storyMoments.length} | 生成时间：${generatedAt}`)
  lines.push('')
  lines.push('## 流程目标')
  lines.push('')
  lines.push('（录制过程的整体业务目的——请在此处补充说明）')
  lines.push('')
  lines.push('---')
  lines.push('')
  lines.push('## 操作步骤')
  lines.push('')

  if (storyMoments.length === 0) {
    lines.push('> 本次录制未提取到可用的时间线信号，无法生成步骤列表。原始素材已保存到本地目录。')
    lines.push('')
  } else {
    storyMoments.forEach((moment, index) => {
      const stepNum = index + 1
      const ts = formatLocalTimestamp(moment.timestampMs)
      const narration = buildStoryNarration(moment)
      const eventText = moment.events.map(formatDetailedEventSummary).join('')
      const relatedUrl = extractStoryUrl(moment.events)
      const relatedApp = extractStoryApp(moment.events)

      lines.push(`### 步骤 ${stepNum} — [${ts}] ${buildStoryStepTitle(moment, stepNum)}`)
      lines.push('')
      if (moment.keyframe) {
        lines.push(`![步骤 ${stepNum} 截图](keyframes/${moment.keyframe.filename})`)
        lines.push('')
      }
      lines.push(`**步骤说明：** ${buildStoryActionSummary(moment, stepNum)}`)
      const contextSummary = buildStoryContextSummary({
        relatedApp,
        relatedUrl,
        eventText,
        narration
      })
      if (contextSummary) {
        lines.push(`**操作环境：** ${contextSummary}`)
      }
      lines.push(`**当前应用：** ${relatedApp || '—'}`)
      lines.push(`**当前页面：** ${relatedUrl || '—'}`)
      lines.push('')
      lines.push('---')
      lines.push('')
    })
  }

  lines.push('## 流程总结')
  lines.push('')
  lines.push(`- **总耗时：** ${durationLabel}`)
  lines.push(`- **关键步骤数：** ${storyMoments.length}`)
  lines.push('- **关键决策点：** （请补充）')
  lines.push('- **可自动化的步骤：** （请标注步骤编号）')
  lines.push('- **需人工判断的步骤：** （请标注步骤编号）')

  return lines.join('\n')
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

function buildStoryStepTitle(moment: StoryMoment, stepNum: number): string {
  const actionEvent = moment.events.find((event) => event.type === 'action')
  if (actionEvent?.type === 'action') {
    const label = `${actionEvent.data.actionType} ${actionEvent.data.target}`.trim()
    if (label) return truncateText(toStoryTitle(label), 32)
  }

  const url = extractStoryUrl(moment.events)
  const app = extractStoryApp(moment.events)
  const narration = buildStoryNarration(moment)

  if (narration) return truncateText(toStoryTitle(narration), 32)
  if (url) return `访问或操作页面 ${truncateText(url, 48)}`
  if (app) return `在 ${truncateText(app, 32)} 中继续操作`
  if (moment.keyframe) return `根据截图执行操作 ${stepNum}`
  return `时间线步骤 ${stepNum}`
}

function buildStoryActionSummary(moment: StoryMoment, stepNum: number): string {
  const actionEvent = moment.events.find((event) => event.type === 'action')
  if (actionEvent?.type === 'action') {
    const actionSummary = formatDetailedEventSummary(actionEvent)
    const narration = buildStoryNarration(moment)
    if (narration) {
      return `${ensureSentence(narration)} 同时，${lowercaseLeading(actionSummary)}。`
    }
    return `${actionSummary}。`
  }

  const url = extractStoryUrl(moment.events)
  const app = extractStoryApp(moment.events)
  const eventText = moment.events.map(formatDetailedEventSummary).join('；')
  const narration = buildStoryNarration(moment)

  if (narration && eventText) {
    return `${ensureSentence(narration)} 同时，${lowercaseLeading(eventText)}。`
  }
  if (narration) {
    return ensureSentence(narration)
  }
  if (eventText) {
    return `${eventText}。`
  }
  if (url) {
    return `围绕页面 ${url} 继续执行该步骤。`
  }
  if (app) {
    return `在应用 ${app} 中执行这一操作。`
  }
  if (moment.keyframe) {
    return `参考截图继续执行第 ${stepNum} 步。`
  }
  return `根据录制轨迹整理出的时间线步骤。`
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

function buildStoryContextSummary(opts: {
  relatedApp: string
  relatedUrl: string
  eventText: string
  narration: string
}): string {
  const parts: string[] = []
  if (opts.relatedApp) parts.push(`应用：${opts.relatedApp}`)
  if (opts.relatedUrl) parts.push(`页面：${opts.relatedUrl}`)
  if (opts.eventText) parts.push(`线索：${opts.eventText}`)
  if (!opts.eventText && opts.narration) parts.push('线索主要来自用户口述与截图')
  return parts.join('；')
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

function toStoryTitle(value: string): string {
  return normalizeNarrationText(value)
    .replace(/^(然后|接着|再|接下来|现在|我先|我就|这里|就是|这个时候)\s*/g, '')
}

function ensureSentence(value: string): string {
  const normalized = normalizeNarrationText(value)
  if (!normalized) return ''
  return /[。！？]$/.test(normalized) ? normalized : `${normalized}。`
}

function lowercaseLeading(value: string): string {
  return value.length > 0 ? `${value.charAt(0).toLowerCase()}${value.slice(1)}` : value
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
  lines.push('- FunASR 调试总览：analysis/funasr/trace.json')
  lines.push('- FunASR 轮询历史：analysis/funasr/poll-history.json')
  lines.push('- FunASR 原始结果：analysis/funasr/raw-result.json')
  lines.push('- FunASR 时间转写：analysis/funasr/transcript.json')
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
  if (event.type === 'action') {
    return `操作 ${event.data.actionType} → ${event.data.target.slice(0, 80)}`
  }
  if (event.type === 'observation') {
    return `观察 ${event.data.content.slice(0, 80)}`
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
