import type { AudioIntent, Keyframe, KeyframeTrigger, RecordingEvent } from '@shared/types'

export const MAX_ANALYSIS_FRAMES = 18

const TRIGGER_PRIORITY: Record<KeyframeTrigger, number> = {
  intent: 0,
  action: 1,
  event: 2,
  visual: 3,
  manual: 4,
  fallback: 5
}

const INTENT_PROXIMITY_MS = 2_000

export function selectFramesForAnalysis(
  keyframes: Keyframe[],
  intents: AudioIntent[],
  _events: RecordingEvent[]
): Keyframe[] {
  if (keyframes.length <= MAX_ANALYSIS_FRAMES) {
    return [...keyframes].sort((left, right) => left.timestamp - right.timestamp)
  }

  const ranked = [...keyframes].sort((left, right) => {
    const priorityDelta = getTriggerPriority(left) - getTriggerPriority(right)
    if (priorityDelta !== 0) {
      return priorityDelta
    }

    const intentDelta = getIntentProximityScore(right, intents) - getIntentProximityScore(left, intents)
    if (intentDelta !== 0) {
      return intentDelta
    }

    return left.timestamp - right.timestamp
  })

  return ranked
    .slice(0, MAX_ANALYSIS_FRAMES)
    .sort((left, right) => left.timestamp - right.timestamp)
}

function getTriggerPriority(keyframe: Keyframe): number {
  if (keyframe.triggerType === 'manual' && keyframe.filename.startsWith('action_')) {
    return TRIGGER_PRIORITY.action
  }

  return TRIGGER_PRIORITY[keyframe.triggerType] ?? 99
}

function getIntentProximityScore(keyframe: Keyframe, intents: AudioIntent[]): number {
  if (intents.length === 0) {
    return 0
  }

  const nearestDistance = intents.reduce((minDistance, intent) => {
    const distance = Math.abs(intent.timestampMs - keyframe.timestamp)
    return Math.min(minDistance, distance)
  }, Number.POSITIVE_INFINITY)

  if (nearestDistance <= INTENT_PROXIMITY_MS) {
    return 1
  }

  return 0
}
