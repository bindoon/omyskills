import { dirname, join } from 'path'
import { mkdir, stat } from 'fs/promises'
import { spawn } from 'child_process'
import { resolveFfmpegPath } from './ffmpeg'

export interface ExtractFramesOptions {
  inputPath: string
  outputDir: string
  fps?: number    // default 2
}

export interface ExtractFramesResult {
  frameDir: string
  frameCount: number
  durationMs: number
}

export async function extractFrames(opts: ExtractFramesOptions): Promise<ExtractFramesResult> {
  const { inputPath, outputDir, fps = 2 } = opts
  await mkdir(outputDir, { recursive: true })

  const resolvedFfmpegPath = resolveFfmpegPath()
  if (!resolvedFfmpegPath) {
    throw new Error('FFmpeg binary not found. Raw recording was saved locally, but keyframe extraction was skipped.')
  }

  const framePattern = join(outputDir, '%05d.jpg')

  return new Promise((resolve, reject) => {
    // First pass: get duration via ffprobe-like detection from ffmpeg stderr
    let durationMs = 0
    let frameCount = 0

    const args = [
      '-i', inputPath,
      '-vf', `fps=${fps}`,
      '-q:v', '3',            // JPEG quality (2-5 is good)
      '-f', 'image2',
      framePattern,
      '-y'                     // overwrite
    ]

    const proc = spawn(resolvedFfmpegPath, args)

    proc.stderr.on('data', (chunk: Buffer) => {
      const text = chunk.toString()
      // Parse duration from "Duration: HH:MM:SS.ss"
      const durationMatch = text.match(/Duration:\s*(\d+):(\d+):(\d+\.\d+)/)
      if (durationMatch) {
        const [, h, m, s] = durationMatch
        durationMs = (parseInt(h) * 3600 + parseInt(m) * 60 + parseFloat(s)) * 1000
      }
      // Count frames from "frame=   N"
      const frameMatch = text.match(/frame=\s*(\d+)/)
      if (frameMatch) {
        frameCount = parseInt(frameMatch[1])
      }
    })

    proc.on('close', (code) => {
      if (code !== 0) {
        reject(new Error(`FFmpeg exited with code ${code}`))
      } else {
        resolve({ frameDir: outputDir, frameCount, durationMs })
      }
    })

    proc.on('error', reject)
  })
}

export async function extractFrameAtTimestamp(
  videoPath: string,
  timestampMs: number,
  outputPath: string
): Promise<void> {
  await mkdir(dirname(outputPath), { recursive: true })

  const resolvedFfmpegPath = resolveFfmpegPath()
  if (!resolvedFfmpegPath) {
    throw new Error('FFmpeg binary not found. Intent-based keyframe extraction was skipped.')
  }

  const safeTimestampMs = Math.max(0, Math.round(timestampMs))
  const args = [
    '-ss', `${safeTimestampMs}ms`,
    '-i', videoPath,
    '-frames:v', '1',
    '-q:v', '2',
    outputPath,
    '-y'
  ]

  await new Promise<void>((resolve, reject) => {
    let stderr = ''
    const proc = spawn(resolvedFfmpegPath, args)

    proc.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString()
    })

    proc.on('close', (code) => {
      if (code !== 0) {
        reject(new Error(`FFmpeg exited with code ${code}: ${stderr.trim()}`))
        return
      }
      resolve()
    })

    proc.on('error', reject)
  })

  try {
    const outputStats = await stat(outputPath)
    if (outputStats.size <= 0) {
      throw new Error(`No frame data generated for timestamp ${safeTimestampMs}ms`)
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    throw new Error(`Failed to extract frame at ${safeTimestampMs}ms: ${message}`)
  }
}
