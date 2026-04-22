import { existsSync } from 'fs'
import { execFileSync } from 'child_process'
// @ts-ignore — ffmpeg-static returns path to binary
import ffmpegPath from 'ffmpeg-static'

export function resolveFfmpegPath(): string | null {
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