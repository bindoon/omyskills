import { createReadStream } from 'fs'
import { writeFile } from 'fs/promises'
import FormData from 'form-data'
import https from 'https'
import http from 'http'
import type { Transcript, TranscriptSegment } from '@shared/types'

export interface WhisperConfig {
  apiKey: string
  baseUrl?: string   // default: https://api.openai.com/v1
  model?: string     // default: whisper-1
}

interface WhisperVerboseResponse {
  language: string
  segments: Array<{
    start: number
    end: number
    text: string
  }>
}

export async function transcribeAudio(
  audioPath: string,
  config: WhisperConfig,
  _recordingBaseTimestamp: number  // absolute Unix ms of recording start — not used here, offsets are relative
): Promise<Transcript> {
  const form = new FormData()
  form.append('file', createReadStream(audioPath))
  form.append('model', config.model ?? 'whisper-1')
  form.append('response_format', 'verbose_json')
  form.append('timestamp_granularities[]', 'segment')

  const baseUrl = config.baseUrl ?? 'https://api.openai.com/v1'
  const url = new URL('/audio/transcriptions', baseUrl)

  const responseText = await new Promise<string>((resolve, reject) => {
    const formHeaders = form.getHeaders()
    const options = {
      hostname: url.hostname,
      port: url.port || (url.protocol === 'https:' ? 443 : 80),
      path: url.pathname,
      method: 'POST',
      headers: {
        ...formHeaders,
        Authorization: `Bearer ${config.apiKey}`
      }
    }

    const transport = url.protocol === 'https:' ? https : http
    const req = transport.request(options, (res) => {
      let data = ''
      res.on('data', (chunk: Buffer) => { data += chunk.toString() })
      res.on('end', () => {
        if (res.statusCode && res.statusCode >= 400) {
          reject(new Error(`Whisper API error ${res.statusCode}: ${data}`))
        } else {
          resolve(data)
        }
      })
    })
    req.on('error', reject)
    form.pipe(req)
  })

  const parsed: WhisperVerboseResponse = JSON.parse(responseText)

  const segments: TranscriptSegment[] = parsed.segments.map((s) => ({
    startTime: Math.round(s.start * 1000),   // convert seconds → ms
    endTime: Math.round(s.end * 1000),
    text: s.text.trim()
  }))

  return { segments, language: parsed.language }
}

export async function saveTranscript(transcriptPath: string, transcript: Transcript): Promise<void> {
  await writeFile(transcriptPath, JSON.stringify(transcript, null, 2), 'utf-8')
}
