import { writeFile } from 'fs/promises'
import type { LlmProviderConfig, LlmProviderType } from './llm-provider'
import { completeText, completeWithImage } from './llm-provider'
import type { AlignedEntry } from '../processing/data-aligner'
import type { ActionEvent, ObservationEvent, UrlChangeEvent, WindowChangeEvent } from '@shared/types'

export interface LlmConfig {
  provider: LlmProviderType
  apiKey: string
  baseUrl: string
  fastModel?: string
  strongModel?: string
}

const DEFAULT_ANTHROPIC_BASE_URL = 'https://api.anthropic.com'
const DEFAULT_FAST_MODEL = 'claude-haiku-4-5'
const DEFAULT_STRONG_MODEL = 'claude-sonnet-4-5'

const FRAME_DESCRIPTION_PROMPT =
  'Briefly describe what is happening on this screen in 1-2 sentences. Focus on the active application, visible content, and any notable UI elements. Be concise.'

function toProviderConfig(opts: {
  config: LlmConfig
  model: string
  maxTokens?: number
}): LlmProviderConfig {
  return {
    provider: opts.config.provider,
    apiKey: opts.config.apiKey,
    baseUrl: opts.config.baseUrl,
    model: opts.model,
    maxTokens: opts.maxTokens
  }
}

export function createAnthropicLlmConfig(opts: {
  apiKey: string
  baseUrl?: string
  fastModel?: string
  strongModel?: string
}): LlmConfig {
  return {
    provider: 'anthropic',
    apiKey: opts.apiKey,
    baseUrl: opts.baseUrl ?? DEFAULT_ANTHROPIC_BASE_URL,
    fastModel: opts.fastModel ?? DEFAULT_FAST_MODEL,
    strongModel: opts.strongModel ?? DEFAULT_STRONG_MODEL
  }
}

export function createOpenAiCompatibleLlmConfig(opts: {
  apiKey: string
  baseUrl: string
  textModel?: string
  visionModel?: string
}): LlmConfig {
  const model = opts.textModel ?? opts.visionModel ?? 'deepseek-v4-flash'
  return {
    provider: 'openai-compatible',
    apiKey: opts.apiKey,
    baseUrl: opts.baseUrl,
    fastModel: opts.visionModel ?? model,
    strongModel: opts.textModel ?? model
  }
}

// ── Frame description (fast model) ────────────────────────────────────────────

export async function describeFrame(opts: {
  framePath: string
  config: LlmConfig
  onProgress?: (msg: string) => void
}): Promise<string> {
  const { framePath, config } = opts
  const model = config.fastModel ?? DEFAULT_FAST_MODEL

  return completeWithImage(
    toProviderConfig({ config, model, maxTokens: 300 }),
    { prompt: FRAME_DESCRIPTION_PROMPT, imagePath: framePath }
  )
}

// ── Timeline generation (strong model) ───────────────────────────────────────

export async function generateTimeline(opts: {
  sessionTitle: string
  entries: AlignedEntry[]
  frameDescriptions: Map<string, string>
  keyframesDir: string
  config: LlmConfig
}): Promise<string> {
  const { sessionTitle, entries, frameDescriptions, config } = opts
  const model = config.strongModel ?? DEFAULT_STRONG_MODEL

  const entrySummaries = entries.map((entry, idx) => {
    const ts = formatTimestamp(entry.timestampMs)
    const kfDesc = entry.keyframe ? (frameDescriptions.get(entry.keyframe.filename) ?? '') : ''
    const transcript = entry.transcriptSegments.map((s) => s.text).join(' ')
    const urlEvents = entry.events
      .filter((e): e is UrlChangeEvent => e.type === 'url-change')
      .map((e) => e.data.url)
      .join(', ')
    const winEvents = entry.events
      .filter((e): e is WindowChangeEvent => e.type === 'window-change')
      .map((e) => e.data.appName)
      .join(', ')
    const actionEvents = entry.events
      .filter((e): e is ActionEvent => e.type === 'action')
      .map((e) => `${e.data.actionType}→${e.data.target}`)
      .join('; ')
    const observationEvents = entry.events
      .filter((e): e is ObservationEvent => e.type === 'observation')
      .map((e) => e.data.content)
      .join('; ')

    const parts = [`[${idx + 1}] T=${ts}`]
    if (entry.keyframe) parts.push(`Screenshot: ${entry.keyframe.filename}`)
    if (kfDesc) parts.push(`Screen: ${kfDesc}`)
    if (transcript) parts.push(`Voice: "${transcript}"`)
    if (urlEvents) parts.push(`URL: ${urlEvents}`)
    if (winEvents) parts.push(`App: ${winEvents}`)
    if (actionEvents) parts.push(`Actions: ${actionEvents}`)
    if (observationEvents) parts.push(`Observations: ${observationEvents}`)

    return parts.join(' | ')
  }).join('\n')

  const systemPrompt = `You are OMySkills, an AI assistant that analyzes business workflow recordings and produces structured timeline documents. Your output must be a clean Markdown document.`

  const userPrompt = `
Generate a structured timeline Markdown document for the following business workflow recording.

**Recording title**: ${sessionTitle}

**Raw data** (each line is a screen capture moment with context):
${entrySummaries}

**Output format requirements**:
1. Start with: # 流程时间线：<descriptive title>
2. Include a "## 流程目标" section describing the overall business objective
3. For each meaningful step, use: ### HH:MM — <step title>
   - 操作: (what was done)
   - 截图: [keyframe filename if known]
   - 说明: (voice narration or inferred context, if any)
4. End with a "## 流程总结" section covering: 总耗时, 重复频率(guess if unknown), 人工判断节点, 可自动化节点
5. Filter out noise (brief mouse movements, accidental clicks)
6. Merge closely related actions into single steps
7. Keep all text in Chinese

Generate the timeline now:`.trim()

  return completeText(
    toProviderConfig({ config, model, maxTokens: 4096 }),
    `${systemPrompt}\n\n${userPrompt}`
  )
}

function formatTimestamp(ms: number): string {
  const totalSec = Math.floor(ms / 1000)
  const h = Math.floor(totalSec / 3600)
  const m = Math.floor((totalSec % 3600) / 60)
  const s = totalSec % 60
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

export async function saveTimeline(timelinePath: string, content: string): Promise<void> {
  await writeFile(timelinePath, content, 'utf-8')
}

// ── Story generation (strong model) ──────────────────────────────────────────

export async function generateStory(opts: {
  sessionTitle: string
  durationMs: number
  storySignalLines: string[]
  rawTranscriptionLines: string[]
  config: LlmConfig
}): Promise<string> {
  const { sessionTitle, durationMs, storySignalLines, rawTranscriptionLines, config } = opts
  const model = config.strongModel ?? DEFAULT_STRONG_MODEL

  const generatedAt = new Date().toISOString().slice(0, 10)
  const durationLabel = formatDuration(durationMs)

  const systemPrompt = `You are OMySkills, an AI assistant that converts workflow recordings into step-by-step procedure documents. Your output will be fed to another AI to generate an executable automation Skill, so it must be precise, structured, and complete. Output clean Markdown in Chinese.`

  const userPrompt = `
Convert the following workflow recording data into a structured procedure document (story.md).

**Recording title**: ${sessionTitle}
**Duration**: ${durationLabel}
**Generated**: ${generatedAt}

**Chronological workflow signals** (already merged by time dimension; combine language, app switching, URLs, and screenshots into a coherent step-by-step story):
${storySignalLines.length > 0 ? storySignalLines.join('\n') : '无'}

**Verbatim raw transcription timeline** (from transcription_url; use it to补全文字时间线, especially when a step has voice but no screenshot):
${rawTranscriptionLines.length > 0 ? rawTranscriptionLines.join('\n') : '无'}

**Output format** (follow EXACTLY):

\`\`\`
# 操作流程：<descriptive Chinese title>

> 录制时长：${durationLabel} | 步骤数：N | 生成时间：${generatedAt}

## 流程目标

（一段话描述这个录制流程的整体业务目的，例如：从某系统下载数据 → 整理到 Excel → 发送邮件）

---

## 操作步骤

### 步骤 1 — [HH:MM:SS] <以用户操作意图或口述内容为核心的步骤标题>

![步骤 1 截图](keyframes/<screenshot_filename>)

**步骤说明：** （用自然中文完整描述这一步做了什么，把用户说的话自然融入叙述，不要机械照抄）
**操作环境：** <app / page / event context if any>
**当前应用：** <app name if known, else —>
**当前页面：** <URL if known, else —>
**规则/判断：** （如果这一步有条件判断或选择逻辑，在这里说明；否则省略此行）

---

### 步骤 2 — [HH:MM:SS] <具体操作名称>
...
\`\`\`

**Important rules:**
- Story.md must be organized strictly by timeline order
- Every meaningful voice/action/event change should appear in the story, even if there is no screenshot for that moment
- This document is for another AI to understand exact user intent and operation order, so prioritize clarity, continuity, and action semantics over UI diary style
- Do NOT output fields named "语音描述" or "原始转写补充"
- Treat spoken words as the primary semantic source for step titles and step descriptions; rewrite them into fluent Chinese prose
- Use the raw transcription timeline to refine wording, recover missing spoken details, and improve timestamps, but merge that content invisibly into the normal narrative
- Each step must have the screenshot image reference \`![步骤 N 截图](keyframes/<filename>)\` if a screenshot filename exists for that step
- Steps without a screenshot should not have an image line
- Fold event log evidence into each relevant step instead of dropping it into a detached appendix
- Merge closely related micro-actions (e.g. click → type → confirm) into a single step
- Prefer a concrete action title derived from what the user is doing or saying, not generic titles like "继续操作" or "页面切换"
- Highlight any conditional logic or decision points using **规则/判断**
- End with a ## 流程总结 section: 总耗时, 关键决策点, 可自动化的步骤, 需人工判断的步骤
- Keep ALL text in Chinese
- Do NOT include the surrounding triple-backtick markers in your actual output

Generate the story.md content now:`.trim()

  return completeText(
    toProviderConfig({ config, model, maxTokens: 6000 }),
    `${systemPrompt}\n\n${userPrompt}`
  )
}

export async function saveStory(storyPath: string, content: string): Promise<void> {
  await writeFile(storyPath, content, 'utf-8')
}

function formatDuration(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(totalSec / 3600)
  const m = Math.floor((totalSec % 3600) / 60)
  const s = totalSec % 60
  if (h > 0) return `${h}小时${m}分${s}秒`
  return `${m}分${s}秒`
}
