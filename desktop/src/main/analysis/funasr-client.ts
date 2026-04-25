import { existsSync } from 'fs'
import { mkdir, writeFile } from 'fs/promises'
import http from 'http'
import https from 'https'
import type { Transcript, TranscriptSegment } from '@shared/types'
import { uploadToOssWithDetails } from './oss-uploader'

const DASHSCOPE_BASE_URL = 'https://dashscope.aliyuncs.com'
const FUNASR_SUBMIT_PATH = '/api/v1/services/audio/asr/transcription'
const FUNASR_POLL_INTERVAL_MS = 3_000
const FUNASR_TIMEOUT_MS = 30 * 60 * 1_000

export interface FunAsrConfig {
  funasrApiKey?: string
  ossAccessKey?: string
  ossSecretKey?: string
  ossBucket?: string
  ossRegion?: string
}

export interface FunAsrResult {
  taskId: string
  taskStatus: string
  transcriptionUrl: string
  raw: unknown
}

export interface FunAsrWord {
  begin_time: number
  end_time: number
  text: string
}

export interface FunAsrSentence {
  begin_time: number
  end_time: number
  text: string
  words?: FunAsrWord[]
}

export interface FunAsrResultJson {
  sentences: FunAsrSentence[]
  words?: FunAsrWord[]
}

export interface FunAsrRunOptions {
  onProgress?: (message: string) => void
  artifactDir?: string
}

interface FunAsrArtifacts {
  sessionId: string
  audioPath: string
  startedAt: string
  upload?: {
    finishedAt: string
    objectKey: string
    bucket: string
    region: string
    url: string
  }
  submit?: {
    finishedAt: string
    taskId: string
    request: {
      model: string
      fileUrl: string
    }
  }
  polls: Array<{
    polledAt: string
    status: string
    response: unknown
  }>
  download?: {
    finishedAt: string
    transcriptionUrl: string
  }
  transcriptionRaw?: unknown
  rawResult?: FunAsrResultJson
  mappedTranscript?: Transcript
  error?: {
    occurredAt: string
    message: string
  }
  completedAt?: string
}

export class FunAsrFallbackError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'FunAsrFallbackError'
  }
}

export async function submitFunAsrTask(fileUrl: string, apiKey: string): Promise<string> {
  const response = await submitFunAsrTaskWithResponse(fileUrl, apiKey)

  const taskId = extractTaskId(response)
  if (!taskId) {
    throw new Error(`FunASR submit response did not include a task_id: ${JSON.stringify(response)}`)
  }

  return taskId
}

export async function submitFunAsrTaskWithResponse(fileUrl: string, apiKey: string): Promise<unknown> {
  return requestJson<unknown>({
    baseUrl: DASHSCOPE_BASE_URL,
    path: FUNASR_SUBMIT_PATH,
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
      'X-DashScope-Async': 'enable'
    },
    body: {
      model: 'fun-asr',
      input: {
        file_urls: [fileUrl]
      }
    }
  })
}

export async function pollFunAsrTask(
  taskId: string,
  apiKey: string,
  onPoll?: (status: string, response: unknown) => void | Promise<void>
): Promise<FunAsrResult> {
  const deadline = Date.now() + FUNASR_TIMEOUT_MS

  while (Date.now() < deadline) {
    const response = await requestJson<unknown>({
      baseUrl: DASHSCOPE_BASE_URL,
      path: `/api/v1/tasks/${encodeURIComponent(taskId)}`,
      method: 'GET',
      headers: {
        Authorization: `Bearer ${apiKey}`
      }
    })

    const taskStatus = extractTaskStatus(response)
    const normalizedStatus = taskStatus?.toUpperCase() ?? 'UNKNOWN'
    await onPoll?.(normalizedStatus, response)

    if (normalizedStatus === 'SUCCEEDED') {
      const transcriptionUrl = extractTranscriptionUrl(response)
      if (!transcriptionUrl) {
        throw new Error(`FunASR task ${taskId} succeeded without a transcription URL`)
      }
      return {
        taskId,
        taskStatus: normalizedStatus,
        transcriptionUrl,
        raw: response
      }
    }

    if (normalizedStatus === 'FAILED' || normalizedStatus === 'CANCELED') {
      throw new Error(extractFailureMessage(response) ?? `FunASR task ${taskId} failed with status ${normalizedStatus}`)
    }

    await delay(FUNASR_POLL_INTERVAL_MS)
  }

  throw new Error(`FunASR task ${taskId} timed out after ${Math.round(FUNASR_TIMEOUT_MS / 60_000)} minutes`)
}

export async function downloadTranscriptionResult(transcriptionUrl: string): Promise<{ raw: unknown; normalized: FunAsrResultJson }> {
  const raw = await requestJson<unknown>({
    absoluteUrl: transcriptionUrl,
    method: 'GET'
  })

  return { raw, normalized: normalizeFunAsrResultJson(raw) }
}

export function mapFunAsrToTranscript(result: FunAsrResultJson): Transcript {
  const segments: TranscriptSegment[] = result.sentences
    .filter((sentence) => typeof sentence.text === 'string' && sentence.text.trim().length > 0)
    .map((sentence) => ({
      startTime: Math.max(0, Math.round(sentence.begin_time)),
      endTime: Math.max(0, Math.round(sentence.end_time)),
      text: sentence.text.trim()
    }))
    .sort((left, right) => left.startTime - right.startTime)

  return { segments }
}

export async function transcribeWithFunAsr(
  audioPath: string,
  sessionId: string,
  config: FunAsrConfig,
  opts: FunAsrRunOptions = {}
): Promise<Transcript> {
  const { onProgress, artifactDir } = opts
  if (!existsSync(audioPath)) {
    throw new FunAsrFallbackError('Audio file is missing, falling back to the visual pipeline.')
  }

  const { funasrApiKey, ossAccessKey, ossSecretKey, ossBucket, ossRegion } = config
  if (!funasrApiKey || !ossAccessKey || !ossSecretKey || !ossBucket || !ossRegion) {
    throw new FunAsrFallbackError('FunASR or OSS credentials are incomplete, falling back to the visual pipeline.')
  }

  const artifacts: FunAsrArtifacts = {
    sessionId,
    audioPath,
    startedAt: new Date().toISOString(),
    polls: []
  }

  try {
    onProgress?.('Uploading audio to OSS...')
    const uploadResult = await uploadToOssWithDetails(audioPath, {
      sessionId,
      accessKeyId: ossAccessKey,
      accessKeySecret: ossSecretKey,
      bucket: ossBucket,
      region: ossRegion
    })
    artifacts.upload = {
      finishedAt: new Date().toISOString(),
      objectKey: uploadResult.objectKey,
      bucket: uploadResult.bucket,
      region: uploadResult.region,
      url: uploadResult.url
    }
    await persistFunAsrArtifacts(artifactDir, artifacts)

    onProgress?.('Submitting FunASR transcription task...')
    const submitResponse = await submitFunAsrTaskWithResponse(uploadResult.url, funasrApiKey)
    const taskId = extractTaskId(submitResponse)
    if (!taskId) {
      throw new Error(`FunASR submit response did not include a task_id: ${JSON.stringify(submitResponse)}`)
    }
    artifacts.submit = {
      finishedAt: new Date().toISOString(),
      taskId,
      request: {
        model: 'fun-asr',
        fileUrl: uploadResult.url
      }
    }
    artifacts.polls.push({
      polledAt: new Date().toISOString(),
      status: 'SUBMITTED',
      response: submitResponse
    })
    await persistFunAsrArtifacts(artifactDir, artifacts)

    onProgress?.('Waiting for FunASR transcription...')
    const taskResult = await pollFunAsrTask(taskId, funasrApiKey, async (status, response) => {
      artifacts.polls.push({
        polledAt: new Date().toISOString(),
        status,
        response
      })
      await persistFunAsrArtifacts(artifactDir, artifacts)
      onProgress?.(`FunASR task status: ${status}`)
    })

    onProgress?.('Downloading FunASR transcription result...')
    const { raw: transcriptionRaw, normalized: resultJson } = await downloadTranscriptionResult(taskResult.transcriptionUrl)
    artifacts.download = {
      finishedAt: new Date().toISOString(),
      transcriptionUrl: taskResult.transcriptionUrl
    }
    artifacts.transcriptionRaw = transcriptionRaw
    artifacts.rawResult = resultJson
    const transcript = mapFunAsrToTranscript(resultJson)
    artifacts.mappedTranscript = transcript
    artifacts.completedAt = new Date().toISOString()
    await persistFunAsrArtifacts(artifactDir, artifacts)
    return transcript
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    artifacts.error = {
      occurredAt: new Date().toISOString(),
      message
    }
    artifacts.completedAt = new Date().toISOString()
    await persistFunAsrArtifacts(artifactDir, artifacts)
    throw new FunAsrFallbackError(message)
  }
}

async function persistFunAsrArtifacts(artifactDir: string | undefined, artifacts: FunAsrArtifacts): Promise<void> {
  if (!artifactDir) {
    return
  }

  await mkdir(artifactDir, { recursive: true })

  await writeFile(
    `${artifactDir}/trace.json`,
    JSON.stringify({
      sessionId: artifacts.sessionId,
      audioPath: artifacts.audioPath,
      startedAt: artifacts.startedAt,
      upload: artifacts.upload,
      submit: artifacts.submit,
      download: artifacts.download,
      error: artifacts.error,
      completedAt: artifacts.completedAt
    }, null, 2),
    'utf-8'
  )

  await writeFile(`${artifactDir}/poll-history.json`, JSON.stringify(artifacts.polls, null, 2), 'utf-8')

  if (artifacts.transcriptionRaw !== undefined) {
    await writeFile(`${artifactDir}/transcription-raw.json`, JSON.stringify(artifacts.transcriptionRaw, null, 2), 'utf-8')
  }

  if (artifacts.rawResult) {
    await writeFile(`${artifactDir}/raw-result.json`, JSON.stringify(artifacts.rawResult, null, 2), 'utf-8')
  }

  if (artifacts.mappedTranscript) {
    await writeFile(`${artifactDir}/transcript.json`, JSON.stringify(artifacts.mappedTranscript, null, 2), 'utf-8')
  }
}

async function requestJson<T>(opts: {
  absoluteUrl?: string
  baseUrl?: string
  path?: string
  method: 'GET' | 'POST'
  headers?: Record<string, string>
  body?: unknown
}): Promise<T> {
  const url = opts.absoluteUrl ? new URL(opts.absoluteUrl) : new URL(opts.path ?? '/', opts.baseUrl)
  const body = opts.body === undefined ? undefined : JSON.stringify(opts.body)

  return new Promise<T>((resolve, reject) => {
    const transport = url.protocol === 'https:' ? https : http
    const req = transport.request({
      hostname: url.hostname,
      port: url.port || (url.protocol === 'https:' ? 443 : 80),
      path: `${url.pathname}${url.search}`,
      method: opts.method,
      headers: {
        ...(body ? { 'Content-Length': Buffer.byteLength(body).toString() } : {}),
        ...opts.headers
      }
    }, (res) => {
      let data = ''
      res.on('data', (chunk: Buffer) => { data += chunk.toString() })
      res.on('end', () => {
        if (res.statusCode && res.statusCode >= 400) {
          reject(new Error(`DashScope API error ${res.statusCode}: ${data}`))
          return
        }

        try {
          resolve(JSON.parse(data) as T)
        } catch {
          reject(new Error(`Failed to parse JSON response: ${data}`))
        }
      })
    })

    req.on('error', reject)
    if (body) {
      req.write(body)
    }
    req.end()
  })
}

function normalizeFunAsrResultJson(value: unknown): FunAsrResultJson {
  const record = asRecord(value)
  const sentences = Array.isArray(record.sentences)
    ? record.sentences.map(normalizeSentence).filter((sentence): sentence is FunAsrSentence => sentence !== null)
    : []

  const words = Array.isArray(record.words)
    ? record.words.map(normalizeWord).filter((word): word is FunAsrWord => word !== null)
    : undefined

  return { sentences, words }
}

function normalizeSentence(value: unknown): FunAsrSentence | null {
  const record = asRecord(value)
  const beginTime = toNumber(record.begin_time)
  const endTime = toNumber(record.end_time)
  const text = typeof record.text === 'string' ? record.text : ''

  if (beginTime === null || endTime === null || !text.trim()) {
    return null
  }

  const words = Array.isArray(record.words)
    ? record.words.map(normalizeWord).filter((word): word is FunAsrWord => word !== null)
    : undefined

  return {
    begin_time: beginTime,
    end_time: endTime,
    text,
    words
  }
}

function normalizeWord(value: unknown): FunAsrWord | null {
  const record = asRecord(value)
  const beginTime = toNumber(record.begin_time)
  const endTime = toNumber(record.end_time)
  const text = typeof record.text === 'string' ? record.text : ''

  if (beginTime === null || endTime === null || !text.trim()) {
    return null
  }

  return {
    begin_time: beginTime,
    end_time: endTime,
    text
  }
}

function extractTaskId(value: unknown): string | null {
  const record = asRecord(value)
  const directTaskId = typeof record.task_id === 'string' ? record.task_id : null
  if (directTaskId) return directTaskId

  const output = asRecord(record.output)
  return typeof output.task_id === 'string' ? output.task_id : null
}

function extractTaskStatus(value: unknown): string | null {
  const record = asRecord(value)
  const directStatus = typeof record.task_status === 'string' ? record.task_status : null
  if (directStatus) return directStatus

  const output = asRecord(record.output)
  if (typeof output.task_status === 'string') {
    return output.task_status
  }

  return typeof output.status === 'string' ? output.status : null
}

function extractTranscriptionUrl(value: unknown): string | null {
  const record = asRecord(value)
  const output = asRecord(record.output)

  if (typeof output.transcription_url === 'string') {
    return output.transcription_url
  }

  const results = Array.isArray(output.results) ? output.results : []
  for (const item of results) {
    const result = asRecord(item)
    if (typeof result.transcription_url === 'string') {
      return result.transcription_url
    }
  }

  return null
}

function extractFailureMessage(value: unknown): string | null {
  const record = asRecord(value)
  if (typeof record.message === 'string' && record.message.trim()) {
    return record.message
  }

  const output = asRecord(record.output)
  if (typeof output.message === 'string' && output.message.trim()) {
    return output.message
  }

  const outputResults = Array.isArray(output.results) ? output.results : []
  for (const item of outputResults) {
    const result = asRecord(item)
    if (typeof result.message === 'string' && result.message.trim()) {
      return result.message
    }
  }

  return null
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? value as Record<string, unknown> : {}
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

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms)
  })
}