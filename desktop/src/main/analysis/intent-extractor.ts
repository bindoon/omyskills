import type { AudioIntent, AudioIntentType, Transcript, TranscriptSegment } from '@shared/types'
import type { LlmProviderType } from './llm-provider'
import { completeText } from './llm-provider'

const DEFAULT_INTENT_MODEL_ANTHROPIC = 'claude-opus-4-7'
const DEFAULT_INTENT_MODEL_OPENAI = 'deepseek-v4-flash'
const MAX_INTENT_COUNT = 20

export interface IntentExtractionConfig {
  intentLlmApiKey?: string
  intentLlmBaseUrl?: string
  intentLlmProvider?: LlmProviderType
  intentLlmModel?: string
}

export async function extractIntents(
  transcript: Transcript,
  config: IntentExtractionConfig
): Promise<AudioIntent[]> {
  if (transcript.segments.length === 0) {
    return []
  }

  if (!config.intentLlmApiKey || !config.intentLlmBaseUrl) {
    return fallbackIntentsFromTranscript(transcript.segments)
  }

  const prompt = buildIntentPrompt(transcript)
  const provider = config.intentLlmProvider ?? 'anthropic'
  const model = config.intentLlmModel ?? (
    provider === 'openai-compatible' ? DEFAULT_INTENT_MODEL_OPENAI : DEFAULT_INTENT_MODEL_ANTHROPIC
  )

  try {
    const response = await completeText({
      provider,
      apiKey: config.intentLlmApiKey,
      baseUrl: config.intentLlmBaseUrl,
      model,
      maxTokens: 2048
    }, prompt)

    const parsed = parseIntentResponse(response)
    if (parsed.length === 0) {
      return fallbackIntentsFromTranscript(transcript.segments)
    }

    return limitIntents(parsed)
  } catch {
    return fallbackIntentsFromTranscript(transcript.segments)
  }
}

function buildIntentPrompt(transcript: Transcript): string {
  const transcriptLines = transcript.segments
    .map((segment) => `[${formatTimestamp(segment.startTime)} - ${formatTimestamp(segment.endTime)}] ${segment.text}`)
    .join('\n')

  return [
    '你是一个业务流程录制分析助手。',
    '请从下面的中文录音转写中提取最多 20 个最关键的用户意图点。',
    '每个意图点都必须是一个 JSON 对象，并且整个输出必须是一个 JSON 数组，不能包含任何额外说明或 Markdown 代码块。',
    '字段要求：',
    '- timestampMs: number，表示相对录制开始的毫秒时间戳',
    '- intentText: string，简洁描述用户此刻想做什么',
    '- intentType: string，只能是 operation/question/navigation/error/other 之一',
    '- confidence: number，0 到 1 之间',
    '提取规则：',
    '- 优先保留真正推动流程前进的步骤，忽略寒暄、重复口头语、无意义停顿',
    '- 如果用户是在提问、报错、切换页面、执行操作，要体现到 intentType',
    '- timestampMs 必须使用最匹配语句的开始时间',
    '- 按时间先后排序输出',
    '',
    'Transcript:',
    transcriptLines
  ].join('\n')
}

function parseIntentResponse(response: string): AudioIntent[] {
  const jsonText = stripCodeFence(response)
  const parsed = JSON.parse(jsonText) as unknown
  if (!Array.isArray(parsed)) {
    throw new Error('Intent response is not an array')
  }

  return parsed
    .map(normalizeIntent)
    .filter((intent): intent is AudioIntent => intent !== null)
}

function normalizeIntent(value: unknown): AudioIntent | null {
  if (typeof value !== 'object' || value === null) {
    return null
  }

  const record = value as Record<string, unknown>
  const timestampMs = toNumber(record.timestampMs)
  const intentText = typeof record.intentText === 'string' ? record.intentText.trim() : ''
  const intentType = normalizeIntentType(record.intentType)
  const confidence = clampConfidence(toNumber(record.confidence) ?? 0.5)

  if (timestampMs === null || !intentText || !intentType) {
    return null
  }

  return {
    timestampMs: Math.max(0, Math.round(timestampMs)),
    intentText,
    intentType,
    confidence
  }
}

function fallbackIntentsFromTranscript(segments: TranscriptSegment[]): AudioIntent[] {
  return limitIntents(
    segments.map((segment) => ({
      timestampMs: segment.startTime,
      intentText: segment.text.trim(),
      intentType: inferIntentType(segment.text),
      confidence: clampConfidence(segment.confidence ?? 0.4)
    }))
      .filter((intent) => intent.intentText.length > 0)
  )
}

function limitIntents(intents: AudioIntent[]): AudioIntent[] {
  return intents
    .slice()
    .sort((left, right) => left.timestampMs - right.timestampMs)
    .slice(0, MAX_INTENT_COUNT)
}

function inferIntentType(text: string): AudioIntentType {
  const normalized = text.toLowerCase()
  if (normalized.includes('?') || normalized.includes('为什么') || normalized.includes('怎么') || normalized.includes('如何')) {
    return 'question'
  }
  if (normalized.includes('报错') || normalized.includes('失败') || normalized.includes('错误') || normalized.includes('异常')) {
    return 'error'
  }
  if (normalized.includes('打开') || normalized.includes('进入') || normalized.includes('切换') || normalized.includes('跳转')) {
    return 'navigation'
  }
  if (normalized.includes('点击') || normalized.includes('填写') || normalized.includes('导出') || normalized.includes('下载') || normalized.includes('提交')) {
    return 'operation'
  }
  return 'other'
}

function normalizeIntentType(value: unknown): AudioIntentType | null {
  if (typeof value !== 'string') {
    return null
  }

  const normalized = value.trim()

  switch (normalized) {
    case 'operation':
    case 'question':
    case 'navigation':
    case 'error':
    case 'other':
      return normalized
    default:
      return null
  }
}

function stripCodeFence(text: string): string {
  const trimmed = text.trim()
  if (!trimmed.startsWith('```')) {
    return trimmed
  }

  return trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
    .trim()
}

function formatTimestamp(ms: number): string {
  const totalSeconds = Math.floor(ms / 1000)
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

function toNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value
  }
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

function clampConfidence(value: number): number {
  return Math.max(0, Math.min(1, value))
}
