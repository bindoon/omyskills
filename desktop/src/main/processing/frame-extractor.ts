import { join } from 'path'
import { mkdir } from 'fs/promises'
import { existsSync } from 'fs'
import { spawn } from 'child_process'
import { execFileSync } from 'child_process'
// @ts-ignore — ffmpeg-static returns path to binary
import ffmpegPath from 'ffmpeg-static'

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

function resolveFfmpegPath(): string | null {
  if (typeof ffmpegPath === 'string' && ffmpegPath.length > 0 && existsSync(ffmpegPath)) {
    return ffmpegPath
  }

  if (process.env['FFMPEG_PATH'] && existsSync(process.env['FFMPEG_PATH'])) {
    return process.env['FFMPEG_PATH']
  }

  try {
    const systemPath = execFileSync('which', ['ffmpeg'], { encoding: 'utf-8' }).trim()
    if (systemPath && existsSync(systemPath)) {
      return systemPath
    }
  } catch {
    // no system ffmpeg available
  }

  return null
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
