import { spawn } from 'child_process'
import { existsSync } from 'fs'
import { resolveFfmpegPath } from './ffmpeg'

export interface MuxMediaOptions {
  videoPath: string
  audioPath: string
  outputPath: string
}

export async function muxSessionMedia(opts: MuxMediaOptions): Promise<boolean> {
  const { videoPath, audioPath, outputPath } = opts

  if (!existsSync(videoPath) || !existsSync(audioPath)) {
    return false
  }

  const ffmpegBinary = resolveFfmpegPath()
  if (!ffmpegBinary) {
    throw new Error('FFmpeg binary not found. Combined playback file was not generated.')
  }

  return new Promise((resolve, reject) => {
    let stderr = ''
    const proc = spawn(ffmpegBinary, [
      '-i', videoPath,
      '-i', audioPath,
      '-c:v', 'copy',
      '-c:a', 'copy',
      '-map', '0:v:0',
      '-map', '1:a:0',
      '-shortest',
      '-y',
      outputPath
    ])

    proc.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString()
    })

    proc.on('close', (code) => {
      if (code !== 0) {
        reject(new Error(`FFmpeg exited with code ${code}: ${stderr.trim() || 'mux failed'}`))
        return
      }

      resolve(true)
    })

    proc.on('error', reject)
  })
}