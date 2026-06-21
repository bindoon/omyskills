import { writeFile } from 'fs/promises'
import type { LlmProviderConfig, LlmProviderType } from './llm-provider'
import { completeText, completeWithImage } from './llm-provider'
import type { AlignedEntry } from '../processing/data-aligner'
import type {
  ActionEvent,
  ExecutionLayer,
  ObservationEvent,
  SkillSpec,
  SkillStep,
  UrlChangeEvent,
  WindowChangeEvent
} from '@shared/types'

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
  skillGoal: string
  durationMs: number
  storySignalLines: string[]
  rawTranscriptionLines: string[]
  config: LlmConfig
}): Promise<string> {
  const { skillGoal, durationMs, storySignalLines, rawTranscriptionLines, config } = opts
  const model = config.strongModel ?? DEFAULT_STRONG_MODEL

  const generatedAt = new Date().toISOString().slice(0, 10)
  const durationLabel = formatDuration(durationMs)

  const systemPrompt = `You are OMySkills, an AI assistant that converts workflow recordings into step-by-step procedure documents. Your output will be fed to another AI to generate an executable automation Skill, so it must be precise, structured, and complete. Output clean Markdown in Chinese.`

  const userPrompt = `
Convert the following workflow recording data into a structured procedure document (story.md).

**Skill goal (user-defined before recording)**: ${skillGoal}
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

（一段话描述技能目标：${skillGoal}。结合录制内容说明这个流程的整体业务目的）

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

// ── Skill generation (strong model) ───────────────────────────────────────────

const VALID_EXECUTION_LAYERS: ExecutionLayer[] = ['api', 'dom', 'accessibility', 'computer-use', 'manual']
const MAX_SKILL_SCREENSHOTS = 18

export interface GenerateSkillResult {
  skillMd: string
  skillSpec: SkillSpec
}

export async function generateSkill(opts: {
  sessionTitle: string
  durationMs: number
  storyMarkdown: string
  storySignalLines: string[]
  availableScreenshots: string[]
  config: LlmConfig
  skillCreatorGuide?: string
}): Promise<GenerateSkillResult> {
  const { sessionTitle, durationMs, storyMarkdown, storySignalLines, availableScreenshots, config, skillCreatorGuide } = opts
  const model = config.strongModel ?? DEFAULT_STRONG_MODEL
  const generatedAt = new Date().toISOString().slice(0, 10)
  const durationLabel = formatDuration(durationMs)
  const screenshotList = availableScreenshots.slice(0, MAX_SKILL_SCREENSHOTS)

  const systemPrompt = skillCreatorGuide
    ? `You are OMySkills Skill Creator. Follow the skill-creator specification below when packaging the output.\n\n${skillCreatorGuide}\n\nOutput must be precise, auditable, and suitable for automation runtimes. Use Chinese for human-readable text.`
    : `You are OMySkills, an AI that converts workflow recordings into executable enterprise Skills. Output must be precise, auditable, and suitable for automation runtimes. Use Chinese for human-readable text.`

  const userPrompt = `
Convert the following workflow recording into an executable Skill package (skill.md + skill.json).

**Recording title**: ${sessionTitle}
**Duration**: ${durationLabel}
**Generated**: ${generatedAt}
**Available screenshot refs** (use ONLY these filenames, at most ${MAX_SKILL_SCREENSHOTS} total across all steps):
${screenshotList.length > 0 ? screenshotList.map((f) => `- keyframes/${f}`).join('\n') : '- (none)'}

**Workflow story (story.md)**:
${storyMarkdown}

**Chronological workflow signals** (voice intent is PRIMARY semantics; events/screenshots are supporting evidence):
${storySignalLines.length > 0 ? storySignalLines.join('\n') : '无'}

**Semantic priority rules**:
1. User voice/narration defines step intent, rules, judgments, and exceptions
2. Structured events (actions, URL/window changes, observations) provide execution evidence
3. Screenshots are optional step evidence — reference at most ${MAX_SKILL_SCREENSHOTS} unique screenshots
4. Each step MUST include executionRoute with primary layer and ordered fallbacks
5. Each step SHOULD include verify assertion when outcome can be checked

**Execution layers** (pick the ideal primary, list fallbacks in degradation order):
- api: REST/GraphQL or vendor SDK call
- dom: browser DOM automation (click, type, select)
- accessibility: OS/browser accessibility tree
- computer-use: vision+mouse keyboard agent
- manual: requires human judgment

**Output format** — respond with EXACTLY these two sections, no extra text:

===SKILL_JSON===
{
  "title": "<Chinese skill title>",
  "version": "1.0.0",
  "inputs": [{ "name": "...", "type": "string|number|boolean|file|date", "description": "...", "required": true }],
  "steps": [{
    "order": 1,
    "title": "<step title from voice intent>",
    "description": "<what to do, incorporating voice rules/judgments>",
    "narration": "<original voice intent if any>",
    "executionRoute": { "primary": "dom", "fallbacks": ["accessibility", "computer-use", "manual"] },
    "verify": { "type": "url-matches|element-visible|text-present|file-exists|custom", "assertion": "<checkable condition>" },
    "screenshotRef": "keyframes/<filename>.jpg",
    "events": ["<brief event evidence>"]
  }]
}

===SKILL_MD===
# Skill：<title>

> 适用场景 | 输入变量 | 版本 | 生成时间

## 何时使用
(when-to-use paragraph in Chinese)

## 输入变量
(table or list of inputs)

## 操作步骤
### 步骤 1 — <title>
![步骤 1](keyframes/<filename>)  (only if screenshot exists)
**执行方式：** primary → fallbacks
**操作说明：** ...
**语音意图：** ...
**验证：** ...
**规则/判断：** (if conditional logic from voice)

## 验证清单
- step-by-step verify summary

Generate the Skill now:`.trim()

  const raw = await completeText(
    toProviderConfig({ config, model, maxTokens: 8000 }),
    `${systemPrompt}\n\n${userPrompt}`
  )

  return parseSkillResponse(raw, sessionTitle, screenshotList)
}

export function parseSkillResponse(
  raw: string,
  fallbackTitle: string,
  allowedScreenshots: string[]
): GenerateSkillResult {
  const jsonMatch = raw.match(/===SKILL_JSON===\s*([\s\S]*?)\s*===SKILL_MD===/)
  const mdMatch = raw.match(/===SKILL_MD===\s*([\s\S]*)$/)

  let skillSpec: SkillSpec
  let skillMd: string

  if (jsonMatch) {
    try {
      const parsed = JSON.parse(jsonMatch[1].trim()) as Partial<SkillSpec>
      skillSpec = normalizeSkillSpec(parsed, fallbackTitle, allowedScreenshots)
    } catch {
      skillSpec = buildMinimalSkillSpec(fallbackTitle, allowedScreenshots)
    }
  } else {
    skillSpec = buildMinimalSkillSpec(fallbackTitle, allowedScreenshots)
  }

  if (mdMatch && mdMatch[1].trim()) {
    skillMd = mdMatch[1].trim()
  } else {
    skillMd = renderSkillMarkdown(skillSpec)
  }

  skillSpec = enforceScreenshotBudget(skillSpec, allowedScreenshots)
  return { skillMd, skillSpec }
}

export function buildLocalSkill(opts: {
  sessionTitle: string
  durationMs: number
  storySignalLines: string[]
  availableScreenshots: string[]
}): GenerateSkillResult {
  const { sessionTitle, durationMs, storySignalLines, availableScreenshots } = opts
  const title = sessionTitle || '未命名流程'
  const steps: SkillStep[] = storySignalLines.slice(0, 30).map((line, index) => {
    const narrationMatch = line.match(/Narration="([^"]*)"/)
    const screenshotMatch = line.match(/Screenshot=([^\s|]+)/)
    const eventsMatch = line.match(/Events=([^|]+)/)
    const narration = narrationMatch?.[1]
    const screenshotFilename = screenshotMatch?.[1]
    const screenshotRef = screenshotFilename && availableScreenshots.includes(screenshotFilename)
      ? `keyframes/${screenshotFilename}`
      : undefined

    return {
      order: index + 1,
      title: narration ? truncateSkillText(narration, 40) : `步骤 ${index + 1}`,
      description: narration ?? line,
      narration,
      executionRoute: inferExecutionRoute(line),
      verify: narration
        ? { type: 'custom', assertion: `确认已完成：${truncateSkillText(narration, 80)}` }
        : undefined,
      screenshotRef,
      events: eventsMatch ? [eventsMatch[1].trim()] : undefined
    }
  })

  const skillSpec = enforceScreenshotBudget({
    title,
    version: '1.0.0',
    inputs: [],
    steps
  }, availableScreenshots)

  const generatedAt = new Date().toISOString().slice(0, 10)
  const durationLabel = formatDuration(durationMs)

  let skillMd = `# Skill：${title}\n\n`
  skillMd += `> 录制时长：${durationLabel} | 步骤数：${steps.length} | 版本：1.0.0 | 生成时间：${generatedAt}\n\n`
  skillMd += `## 何时使用\n\n基于录制「${title}」生成的可执行操作规程。\n\n`
  skillMd += `## 操作步骤\n\n`
  skillMd += renderSkillStepsMarkdown(skillSpec.steps)
  skillMd += `\n## 验证清单\n\n`
  skillSpec.steps.forEach((step) => {
    if (step.verify) {
      skillMd += `- 步骤 ${step.order}：${step.verify.assertion}\n`
    }
  })

  return { skillMd, skillSpec }
}

function normalizeSkillSpec(
  parsed: Partial<SkillSpec>,
  fallbackTitle: string,
  allowedScreenshots: string[]
): SkillSpec {
  const allowedSet = new Set(allowedScreenshots.map((f) => `keyframes/${f}`))
  const steps = (parsed.steps ?? []).map((step, index) => normalizeSkillStep(step, index + 1, allowedSet))

  return {
    title: typeof parsed.title === 'string' && parsed.title.trim() ? parsed.title.trim() : fallbackTitle,
    version: typeof parsed.version === 'string' ? parsed.version : '1.0.0',
    inputs: Array.isArray(parsed.inputs) ? parsed.inputs.filter(isValidSkillInput) : [],
    steps
  }
}

function normalizeSkillStep(
  step: Partial<SkillStep>,
  defaultOrder: number,
  allowedScreenshots: Set<string>
): SkillStep {
  const screenshotRef = typeof step.screenshotRef === 'string' && allowedScreenshots.has(step.screenshotRef)
    ? step.screenshotRef
    : undefined

  return {
    order: typeof step.order === 'number' ? step.order : defaultOrder,
    title: typeof step.title === 'string' ? step.title : `步骤 ${defaultOrder}`,
    description: typeof step.description === 'string' ? step.description : '',
    narration: typeof step.narration === 'string' ? step.narration : undefined,
    executionRoute: normalizeExecutionRoute(step.executionRoute),
    verify: step.verify && typeof step.verify.type === 'string' && typeof step.verify.assertion === 'string'
      ? { type: step.verify.type, assertion: step.verify.assertion }
      : undefined,
    screenshotRef,
    events: Array.isArray(step.events) ? step.events.filter((e): e is string => typeof e === 'string') : undefined
  }
}

function normalizeExecutionRoute(route: Partial<SkillStep['executionRoute']> | undefined): SkillStep['executionRoute'] {
  const primary = isExecutionLayer(route?.primary) ? route.primary : 'manual'
  const fallbacks = Array.isArray(route?.fallbacks)
    ? route.fallbacks.filter(isExecutionLayer).filter((layer) => layer !== primary)
    : ['computer-use', 'manual'].filter((layer) => layer !== primary) as ExecutionLayer[]

  return { primary, fallbacks }
}

function isExecutionLayer(value: unknown): value is ExecutionLayer {
  return typeof value === 'string' && VALID_EXECUTION_LAYERS.includes(value as ExecutionLayer)
}

function isValidSkillInput(input: unknown): input is SkillSpec['inputs'][number] {
  if (!input || typeof input !== 'object') return false
  const record = input as Record<string, unknown>
  return typeof record.name === 'string' && typeof record.description === 'string'
}

function enforceScreenshotBudget(spec: SkillSpec, allowedScreenshots: string[]): SkillSpec {
  const allowedSet = new Set(allowedScreenshots.map((f) => `keyframes/${f}`))
  const used = new Set<string>()
  let count = 0

  const steps = spec.steps.map((step) => {
    if (!step.screenshotRef || !allowedSet.has(step.screenshotRef)) {
      return { ...step, screenshotRef: undefined }
    }
    if (used.has(step.screenshotRef) || count >= MAX_SKILL_SCREENSHOTS) {
      return { ...step, screenshotRef: undefined }
    }
    used.add(step.screenshotRef)
    count++
    return step
  })

  return { ...spec, steps }
}

function buildMinimalSkillSpec(title: string, _allowedScreenshots: string[]): SkillSpec {
  return {
    title,
    version: '1.0.0',
    inputs: [],
    steps: [{
      order: 1,
      title: '执行录制的操作流程',
      description: '请根据 story.md 补充详细步骤。',
      executionRoute: { primary: 'manual', fallbacks: [] }
    }]
  }
}

function renderSkillMarkdown(spec: SkillSpec): string {
  let md = `# Skill：${spec.title}\n\n`
  md += `> 版本：${spec.version} | 步骤数：${spec.steps.length}\n\n`
  if (spec.inputs.length > 0) {
    md += `## 输入变量\n\n`
    spec.inputs.forEach((input) => {
      md += `- **${input.name}** (${input.type})：${input.description}\n`
    })
    md += '\n'
  }
  md += `## 操作步骤\n\n`
  md += renderSkillStepsMarkdown(spec.steps)
  return md
}

function renderSkillStepsMarkdown(steps: SkillStep[]): string {
  return steps.map((step) => {
    const lines: string[] = []
    lines.push(`### 步骤 ${step.order} — ${step.title}`)
    lines.push('')
    if (step.screenshotRef) {
      lines.push(`![步骤 ${step.order}](${step.screenshotRef})`)
      lines.push('')
    }
    const route = [step.executionRoute.primary, ...step.executionRoute.fallbacks].join(' → ')
    lines.push(`**执行方式：** ${route}`)
    lines.push(`**操作说明：** ${step.description}`)
    if (step.narration) lines.push(`**语音意图：** ${step.narration}`)
    if (step.verify) lines.push(`**验证：** ${step.verify.type} — ${step.verify.assertion}`)
    if (step.events?.length) lines.push(`**事件证据：** ${step.events.join('；')}`)
    lines.push('')
    lines.push('---')
    lines.push('')
    return lines.join('\n')
  }).join('\n')
}

function inferExecutionRoute(signalLine: string): SkillStep['executionRoute'] {
  if (/URL=|Actions=|App=/.test(signalLine)) {
    return { primary: 'dom', fallbacks: ['accessibility', 'computer-use', 'manual'] }
  }
  return { primary: 'manual', fallbacks: ['computer-use'] }
}

function truncateSkillText(value: string, maxLength: number): string {
  return value.length > maxLength ? `${value.slice(0, maxLength - 1)}…` : value
}

export async function saveSkill(skillPath: string, content: string): Promise<void> {
  await writeFile(skillPath, content, 'utf-8')
}

export async function saveSkillSpec(skillJsonPath: string, spec: SkillSpec): Promise<void> {
  await writeFile(skillJsonPath, JSON.stringify(spec, null, 2), 'utf-8')
}

function formatDuration(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(totalSec / 3600)
  const m = Math.floor((totalSec % 3600) / 60)
  const s = totalSec % 60
  if (h > 0) return `${h}小时${m}分${s}秒`
  return `${m}分${s}秒`
}
