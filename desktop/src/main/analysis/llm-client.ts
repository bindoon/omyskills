import { readFile, writeFile } from 'fs/promises'
import https from 'https'
import http from 'http'
import type { AlignedEntry } from '../processing/data-aligner'

export interface LlmConfig {
  apiKey: string
  baseUrl?: string           // default: https://api.anthropic.com
  fastModel?: string         // lightweight, for frame descriptions
  strongModel?: string       // powerful, for timeline synthesis
}

const DEFAULT_FAST_MODEL = 'claude-haiku-4-5'
const DEFAULT_STRONG_MODEL = 'claude-sonnet-4-5'

// ── Low-level Anthropic API helper ────────────────────────────────────────────

interface AnthropicMessage {
  role: 'user' | 'assistant'
  content: Array<{ type: 'text'; text: string } | { type: 'image'; source: { type: 'base64'; media_type: string; data: string } }>
}

async function anthropicRequest(opts: {
  apiKey: string
  baseUrl: string
  model: string
  messages: AnthropicMessage[]
  maxTokens?: number
}): Promise<string> {
  const { apiKey, baseUrl, model, messages, maxTokens = 2048 } = opts
  const url = new URL('/v1/messages', baseUrl)
  const body = JSON.stringify({ model, max_tokens: maxTokens, messages })

  return new Promise((resolve, reject) => {
    const options = {
      hostname: url.hostname,
      port: url.port || (url.protocol === 'https:' ? 443 : 80),
      path: url.pathname,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        'Content-Length': Buffer.byteLength(body)
      }
    }

    const transport = url.protocol === 'https:' ? https : http
    const req = transport.request(options, (res) => {
      let data = ''
      res.on('data', (chunk: Buffer) => { data += chunk.toString() })
      res.on('end', () => {
        if (res.statusCode && res.statusCode >= 400) {
          reject(new Error(`LLM API error ${res.statusCode}: ${data}`))
          return
        }
        try {
          const parsed = JSON.parse(data)
          resolve(parsed.content?.[0]?.text ?? '')
        } catch {
          reject(new Error(`Failed to parse LLM response: ${data}`))
        }
      })
    })
    req.on('error', reject)
    req.write(body)
    req.end()
  })
}

// ── Frame description (fast model) ────────────────────────────────────────────

export async function describeFrame(opts: {
  framePath: string
  config: LlmConfig
  onProgress?: (msg: string) => void
}): Promise<string> {
  const { framePath, config } = opts
  const baseUrl = config.baseUrl ?? 'https://api.anthropic.com'
  const model = config.fastModel ?? DEFAULT_FAST_MODEL

  const imageData = await readFile(framePath)
  const base64 = imageData.toString('base64')

  const description = await anthropicRequest({
    apiKey: config.apiKey,
    baseUrl,
    model,
    maxTokens: 300,
    messages: [{
      role: 'user',
      content: [
        {
          type: 'image',
          source: { type: 'base64', media_type: 'image/jpeg', data: base64 }
        },
        {
          type: 'text',
          text: 'Briefly describe what is happening on this screen in 1-2 sentences. Focus on the active application, visible content, and any notable UI elements. Be concise.'
        }
      ]
    }]
  })

  return description.trim()
}

// ── Timeline generation (strong model) ───────────────────────────────────────

export async function generateTimeline(opts: {
  sessionTitle: string
  entries: AlignedEntry[]
  frameDescriptions: Map<string, string>  // filename → description
  keyframesDir: string
  config: LlmConfig
}): Promise<string> {
  const { sessionTitle, entries, frameDescriptions, config } = opts
  const baseUrl = config.baseUrl ?? 'https://api.anthropic.com'
  const model = config.strongModel ?? DEFAULT_STRONG_MODEL

  // Build a text summary of all aligned entries for the prompt
  const entrySummaries = entries.map((entry, idx) => {
    const ts = formatTimestamp(entry.timestampMs)
    const kfDesc = entry.keyframe ? (frameDescriptions.get(entry.keyframe.filename) ?? '') : ''
    const transcript = entry.transcriptSegments.map((s) => s.text).join(' ')
    const urlEvents = entry.events
      .filter((e) => e.type === 'url-change')
      .map((e) => (e as any).data.url)
      .join(', ')
    const winEvents = entry.events
      .filter((e) => e.type === 'window-change')
      .map((e) => (e as any).data.appName)
      .join(', ')

    const parts = [`[${idx + 1}] T=${ts}`]
    if (kfDesc) parts.push(`Screen: ${kfDesc}`)
    if (transcript) parts.push(`Voice: "${transcript}"`)
    if (urlEvents) parts.push(`URL: ${urlEvents}`)
    if (winEvents) parts.push(`App: ${winEvents}`)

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

  return anthropicRequest({
    apiKey: config.apiKey,
    baseUrl,
    model,
    maxTokens: 4096,
    messages: [{
      role: 'user',
      content: [{ type: 'text', text: `${systemPrompt}\n\n${userPrompt}` }]
    }]
  })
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
