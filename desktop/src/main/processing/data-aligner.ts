import type { Keyframe, TranscriptSegment, RecordingEvent } from '@shared/types'

export interface AlignedEntry {
  timestampMs: number
  keyframe?: Keyframe
  transcriptSegments: TranscriptSegment[]
  events: RecordingEvent[]
}

/**
 * Merges keyframes, transcript segments, and events into a unified
 * chronological timeline. Each entry is anchored by a keyframe timestamp.
 * Transcript segments and events that fall within ±window of the keyframe
 * are attached to it.
 */
export function alignStreams(opts: {
  keyframes: Keyframe[]
  transcriptSegments: TranscriptSegment[]
  events: RecordingEvent[]
  windowMs?: number   // default: 5000ms (±5s)
}): AlignedEntry[] {
  const { keyframes, transcriptSegments, events, windowMs = 5000 } = opts

  // Sort all inputs by timestamp
  const sortedKeyframes = [...keyframes].sort((a, b) => a.timestamp - b.timestamp)

  return sortedKeyframes.map((kf) => {
    const lo = kf.timestamp - windowMs
    const hi = kf.timestamp + windowMs

    const nearbyTranscripts = transcriptSegments.filter(
      (s) => s.startTime <= hi && s.endTime >= lo
    )

    const nearbyEvents = events.filter(
      (e) => e.timestamp >= lo && e.timestamp <= hi
    )

    return {
      timestampMs: kf.timestamp,
      keyframe: kf,
      transcriptSegments: nearbyTranscripts,
      events: nearbyEvents
    }
  })
}
