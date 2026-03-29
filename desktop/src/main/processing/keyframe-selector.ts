import { readdirSync, copyFileSync } from 'fs'
import { writeFile, mkdir } from 'fs/promises'
import { join } from 'path'
import { computeFrameDiff } from './frame-diff'
import type { Keyframe, KeyframeTrigger, RecordingEvent } from '@shared/types'

const DIFF_THRESHOLD = 0.05          // 5% pixel change = visual keyframe
const FALLBACK_GAP_MS = 10_000       // 10s max gap without a keyframe
const DEDUP_SIMILARITY_THRESHOLD = 0.02  // frames within 2% diff are "same scene"

interface RawFrame {
  filename: string     // e.g. "00042.jpg"
  framePath: string    // full path
  timestampMs: number  // ms from recording start at fps=2
}

export interface KeyframeSelectionResult {
  keyframes: Keyframe[]
  keyframesDir: string
}

export async function selectKeyframes(opts: {
  frameDir: string
  outputDir: string
  fps: number
  durationMs: number
  events: RecordingEvent[]
}): Promise<KeyframeSelectionResult> {
  const { frameDir, outputDir, fps, events } = opts

  await mkdir(outputDir, { recursive: true })

  // ── Build sorted list of raw frames
  const files = readdirSync(frameDir)
    .filter((f) => f.endsWith('.jpg'))
    .sort()

  const frames: RawFrame[] = files.map((f, idx) => ({
    filename: f,
    framePath: join(frameDir, f),
    timestampMs: Math.round((idx / fps) * 1000)
  }))

  if (frames.length === 0) return { keyframes: [], keyframesDir: outputDir }

  // ── Event timestamps for event-triggered keyframes
  const eventTimestamps = new Set(
    events
      .filter((e) => e.type === 'url-change' || e.type === 'window-change')
      .map((e) => e.timestamp)
  )

  // ── Select candidate keyframes
  const candidates: Array<{ frame: RawFrame; diffScore: number; trigger: KeyframeTrigger }> = []
  let lastKeyframeTs = -FALLBACK_GAP_MS

  for (let i = 0; i < frames.length; i++) {
    const frame = frames[i]
    let trigger: KeyframeTrigger | null = null
    let diffScore = 0

    // 1. Visual diff trigger
    if (i > 0) {
      diffScore = await computeFrameDiff(frames[i - 1].framePath, frame.framePath)
      if (diffScore >= DIFF_THRESHOLD) {
        trigger = 'visual'
      }
    }

    // 2. Event-triggered (URL/window change near this frame's timestamp)
    if (!trigger) {
      for (const eventTs of eventTimestamps) {
        // Frame is within ±1s of the event
        if (Math.abs(frame.timestampMs - eventTs) <= 1000) {
          trigger = 'event'
          break
        }
      }
    }

    // 3. Time-based fallback
    if (!trigger && frame.timestampMs - lastKeyframeTs >= FALLBACK_GAP_MS) {
      trigger = 'fallback'
    }

    if (trigger) {
      candidates.push({ frame, diffScore, trigger })
      lastKeyframeTs = frame.timestampMs
    }
  }

  // Always include the first frame
  if (candidates.length === 0 || candidates[0].frame !== frames[0]) {
    candidates.unshift({ frame: frames[0], diffScore: 0, trigger: 'fallback' })
  }

  // ── Deduplicate: within a "scene" (consecutive visually similar candidates), keep highest diff
  const deduplicated = deduplicateCandidates(candidates)

  // ── Copy final keyframes to outputDir and build manifest
  const keyframes: Keyframe[] = []
  for (let i = 0; i < deduplicated.length; i++) {
    const { frame, diffScore, trigger } = deduplicated[i]
    const outFilename = `${String(i + 1).padStart(4, '0')}.jpg`
    copyFileSync(frame.framePath, join(outputDir, outFilename))
    keyframes.push({
      filename: outFilename,
      timestamp: frame.timestampMs,
      diffScore,
      triggerType: trigger
    })
  }

  return { keyframes, keyframesDir: outputDir }
}

function deduplicateCandidates(
  candidates: Array<{ frame: RawFrame; diffScore: number; trigger: KeyframeTrigger }>
): typeof candidates {
  if (candidates.length <= 1) return candidates

  const result: typeof candidates = []
  let clusterStart = 0

  for (let i = 1; i <= candidates.length; i++) {
    const isNewCluster = i === candidates.length || candidates[i].diffScore > DEDUP_SIMILARITY_THRESHOLD

    if (isNewCluster) {
      // Keep the candidate with highest diffScore in this cluster
      const cluster = candidates.slice(clusterStart, i)
      const best = cluster.reduce((a, b) => (a.diffScore >= b.diffScore ? a : b))
      result.push(best)
      clusterStart = i
    }
  }

  return result
}

export async function writeKeyframesManifest(
  manifestPath: string,
  keyframes: Keyframe[]
): Promise<void> {
  await writeFile(manifestPath, JSON.stringify(keyframes, null, 2), 'utf-8')
}
