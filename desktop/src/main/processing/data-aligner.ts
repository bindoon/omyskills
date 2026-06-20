import type { Keyframe, TranscriptSegment, RecordingEvent } from '@shared/types'

export interface AlignedEntry {
  timestampMs: number
  keyframe?: Keyframe
  transcriptSegments: TranscriptSegment[]
  events: RecordingEvent[]
}

function isEventAnchorType(event: RecordingEvent): boolean {
  return event.type === 'action' || event.type === 'observation'
}

function collectNearbyTranscripts(
  anchorMs: number,
  transcriptSegments: TranscriptSegment[],
  windowMs: number
): TranscriptSegment[] {
  const lo = anchorMs - windowMs
  const hi = anchorMs + windowMs
  return transcriptSegments.filter(
    (segment) => segment.startTime <= hi && segment.endTime >= lo
  )
}

function collectNearbyEvents(
  anchorMs: number,
  events: RecordingEvent[],
  windowMs: number
): RecordingEvent[] {
  const lo = anchorMs - windowMs
  const hi = anchorMs + windowMs
  return events.filter((event) => event.timestamp >= lo && event.timestamp <= hi)
}

function hasNearbyAnchor(
  timestampMs: number,
  entries: AlignedEntry[],
  windowMs: number
): boolean {
  return entries.some((entry) => Math.abs(entry.timestampMs - timestampMs) <= windowMs)
}

/**
 * Merges keyframes, transcript segments, and events into a unified
 * chronological timeline. Keyframe-anchored entries are preferred; when no
 * keyframe exists nearby, action/observation events become secondary anchors.
 */
export function alignStreams(opts: {
  keyframes: Keyframe[]
  transcriptSegments: TranscriptSegment[]
  events: RecordingEvent[]
  windowMs?: number   // default: 5000ms (±5s)
}): AlignedEntry[] {
  const { keyframes, transcriptSegments, events, windowMs = 5000 } = opts

  const sortedKeyframes = [...keyframes].sort((a, b) => a.timestamp - b.timestamp)

  const entries: AlignedEntry[] = sortedKeyframes.map((keyframe) => ({
    timestampMs: keyframe.timestamp,
    keyframe,
    transcriptSegments: collectNearbyTranscripts(keyframe.timestamp, transcriptSegments, windowMs),
    events: collectNearbyEvents(keyframe.timestamp, events, windowMs)
  }))

  const eventAnchors = events
    .filter(isEventAnchorType)
    .filter((event) => !hasNearbyAnchor(event.timestamp, entries, windowMs))
    .sort((left, right) => left.timestamp - right.timestamp)

  for (const anchorEvent of eventAnchors) {
    entries.push({
      timestampMs: anchorEvent.timestamp,
      transcriptSegments: collectNearbyTranscripts(anchorEvent.timestamp, transcriptSegments, windowMs),
      events: collectNearbyEvents(anchorEvent.timestamp, events, windowMs)
    })
  }

  return entries.sort((left, right) => left.timestampMs - right.timestampMs)
}
