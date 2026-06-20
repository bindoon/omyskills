import { readFile } from 'fs/promises'
import http from 'http'
import https from 'https'

export type LlmProviderType = 'anthropic' | 'openai-compatible'

export interface LlmProviderConfig {
  provider: LlmProviderType
  apiKey: string
  baseUrl: string
  model: string
  maxTokens?: number
}

interface AnthropicContentBlock {
  type: 'text'
  text: string
}

interface AnthropicImageBlock {
  type: 'image'
  source: { type: 'base64'; media_type: string; data: string }
}

type AnthropicMessageContent = AnthropicContentBlock | AnthropicImageBlock

interface OpenAiTextBlock {
  type: 'text'
  text: string
}

interface OpenAiImageBlock {
  type: 'image_url'
  image_url: { url: string }
}

type OpenAiMessageContent = OpenAiTextBlock | OpenAiImageBlock

export async function completeText(
  config: LlmProviderConfig,
  prompt: string
): Promise<string> {
  if (config.provider === 'anthropic') {
    return anthropicRequest({
      apiKey: config.apiKey,
      baseUrl: config.baseUrl,
      model: config.model,
      maxTokens: config.maxTokens ?? 2048,
      messages: [{
        role: 'user',
        content: [{ type: 'text', text: prompt }]
      }]
    })
  }

  return openAiCompatibleRequest({
    apiKey: config.apiKey,
    baseUrl: config.baseUrl,
    model: config.model,
    maxTokens: config.maxTokens ?? 2048,
    messages: [{
      role: 'user',
      content: [{ type: 'text', text: prompt }]
    }]
  })
}

export async function completeWithImage(
  config: LlmProviderConfig,
  opts: {
    prompt: string
    imagePath: string
    mediaType?: string
  }
): Promise<string> {
  const imageData = await readFile(opts.imagePath)
  const base64 = imageData.toString('base64')
  const mediaType = opts.mediaType ?? 'image/jpeg'

  if (config.provider === 'anthropic') {
    return anthropicRequest({
      apiKey: config.apiKey,
      baseUrl: config.baseUrl,
      model: config.model,
      maxTokens: config.maxTokens ?? 300,
      messages: [{
        role: 'user',
        content: [
          {
            type: 'image',
            source: { type: 'base64', media_type: mediaType, data: base64 }
          },
          { type: 'text', text: opts.prompt }
        ]
      }]
    })
  }

  return openAiCompatibleRequest({
    apiKey: config.apiKey,
    baseUrl: config.baseUrl,
    model: config.model,
    maxTokens: config.maxTokens ?? 300,
    messages: [{
      role: 'user',
      content: [
        {
          type: 'image_url',
          image_url: { url: `data:${mediaType};base64,${base64}` }
        },
        { type: 'text', text: opts.prompt }
      ]
    }]
  })
}

async function anthropicRequest(opts: {
  apiKey: string
  baseUrl: string
  model: string
  maxTokens: number
  messages: Array<{ role: 'user' | 'assistant'; content: AnthropicMessageContent[] }>
}): Promise<string> {
  const { apiKey, baseUrl, model, messages, maxTokens } = opts
  const url = new URL('/v1/messages', baseUrl)
  const body = JSON.stringify({ model, max_tokens: maxTokens, messages })

  return httpJsonRequest({
    url,
    body,
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01'
    },
    parseResponse: (data) => {
      const parsed = JSON.parse(data) as { content?: Array<{ text?: string }> }
      return parsed.content?.[0]?.text ?? ''
    },
    errorPrefix: 'LLM API'
  })
}

async function openAiCompatibleRequest(opts: {
  apiKey: string
  baseUrl: string
  model: string
  maxTokens: number
  messages: Array<{ role: 'user' | 'assistant'; content: OpenAiMessageContent[] | string }>
}): Promise<string> {
  const { apiKey, baseUrl, model, messages, maxTokens } = opts
  const url = new URL('/chat/completions', baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`)
  const body = JSON.stringify({ model, max_tokens: maxTokens, messages })

  return httpJsonRequest({
    url,
    body,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`
    },
    parseResponse: (data) => {
      const parsed = JSON.parse(data) as {
        choices?: Array<{ message?: { content?: string } }>
      }
      return parsed.choices?.[0]?.message?.content ?? ''
    },
    errorPrefix: 'OpenAI-compatible LLM API'
  })
}

async function httpJsonRequest(opts: {
  url: URL
  body: string
  headers: Record<string, string>
  parseResponse: (data: string) => string
  errorPrefix: string
}): Promise<string> {
  const { url, body, headers, parseResponse, errorPrefix } = opts

  return new Promise((resolve, reject) => {
    const transport = url.protocol === 'https:' ? https : http
    const req = transport.request({
      hostname: url.hostname,
      port: url.port || (url.protocol === 'https:' ? 443 : 80),
      path: `${url.pathname}${url.search}`,
      method: 'POST',
      headers: {
        ...headers,
        'Content-Length': Buffer.byteLength(body)
      }
    }, (res) => {
      let data = ''
      res.on('data', (chunk: Buffer) => { data += chunk.toString() })
      res.on('end', () => {
        if (res.statusCode && res.statusCode >= 400) {
          reject(new Error(`${errorPrefix} error ${res.statusCode}: ${data}`))
          return
        }

        try {
          const text = parseResponse(data).trim()
          if (!text) {
            reject(new Error(`${errorPrefix} returned empty content`))
            return
          }
          resolve(text)
        } catch {
          reject(new Error(`Failed to parse ${errorPrefix} response: ${data}`))
        }
      })
    })

    req.on('error', reject)
    req.write(body)
    req.end()
  })
}
