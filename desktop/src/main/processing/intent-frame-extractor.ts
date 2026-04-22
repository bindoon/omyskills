import { dirname, join } from 'path'
import { mkdir } from 'fs/promises'
import type { AudioIntent, Keyframe, RecordingEvent } from '@shared/types'
import { extractFrameAtTimestamp, extractFrames } from './frame-extractor'
import { selectKeyframes } from './keyframe-selector'

export interface IntentKeyframeFallbackOptions {
  durationMs: number
  events: RecordingEvent[]
  fps?: number
  tempFrameDir?: string
}

export async function extractIntentKeyframes(
  intents: AudioIntent[],
  videoPath: string,
  keyframesDir: string,
  fallbackOptions?: IntentKeyframeFallbackOptions
): Promise<Keyframe[]> {
  await mkdir(keyframesDir, { recursive: true })

  if (intents.length === 0) {
    if (!fallbackOptions) {
      return []
    }

    const fps = fallbackOptions.fps ?? 2
    const tempFrameDir = fallbackOptions.tempFrameDir ?? join(dirname(keyframesDir), '_frames_tmp')
    const extractResult = await extractFrames({
      inputPath: videoPath,
      outputDir: tempFrameDir,
      fps
    })
    const selectionResult = await selectKeyframes({
      frameDir: extractResult.frameDir,
      outputDir: keyframesDir,
      fps,
      durationMs: fallbackOptions.durationMs,
      events: fallbackOptions.events
    })
    return selectionResult.keyframes
  }

  const keyframes: Keyframe[] = []

  for (let index = 0; index < intents.length; index++) {
    const intent = intents[index]
    const filename = `intent_${String(index + 1).padStart(4, '0')}.jpg`
    const outputPath = join(keyframesDir, filename)

    try {
      await extractFrameAtTimestamp(videoPath, intent.timestampMs, outputPath)
      keyframes.push({
        filename,
        timestamp: intent.timestampMs,
        diffScore: 0,
        triggerType: 'intent'
      })
    } catch {
      // Skip individual timestamp extraction failures and keep successful keyframes.
    }
  }

  return keyframes
}