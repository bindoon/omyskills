// ─── Recording Session ──────────────────────────────────────────────────────

export type RecordingStatus = 'idle' | 'recording' | 'processing' | 'complete' | 'error'

export interface RecordingSession {
  id: string            // e.g. "2026-03-29_14-30_zhoushan-data"
  title: string
  startTime: number     // Unix ms
  endTime?: number      // Unix ms
  durationMs?: number
  status: RecordingStatus
  directoryPath: string
  errorMessage?: string
}

// ─── Event Log ──────────────────────────────────────────────────────────────

export type EventType =
  | 'url-change'
  | 'window-change'
  | 'file-created'
  | 'file-modified'
  | 'file-deleted'
  | 'action'
  | 'observation'

export interface BaseEvent {
  timestamp: number   // ms relative to recording start
  type: EventType
}

export interface UrlChangeEvent extends BaseEvent {
  type: 'url-change'
  data: {
    url: string
    title: string
    browser: string
    previousUrl?: string
  }
}

export interface WindowChangeEvent extends BaseEvent {
  type: 'window-change'
  data: {
    appName: string
    windowTitle: string
    previousApp?: string
  }
}

export interface FileEvent extends BaseEvent {
  type: 'file-created' | 'file-modified' | 'file-deleted'
  data: {
    filename: string
    path: string
    size?: number
  }
}

export type ActionSource = 'human' | 'computer-use'

export interface ActionEvent extends BaseEvent {
  type: 'action'
  data: {
    actionType: string
    target: string
    params?: Record<string, unknown>
    result?: string
    screenshotRef?: string
    source: ActionSource
  }
}

export interface ObservationEvent extends BaseEvent {
  type: 'observation'
  data: {
    content: string
    source?: ActionSource
  }
}

export type RecordingEvent =
  | UrlChangeEvent
  | WindowChangeEvent
  | FileEvent
  | ActionEvent
  | ObservationEvent

// ─── Keyframe ────────────────────────────────────────────────────────────────

export type KeyframeTrigger = 'visual' | 'event' | 'fallback' | 'intent' | 'manual' | 'action'

export interface Keyframe {
  filename: string        // e.g. "0042.jpg" in analysis/ dir
  timestamp: number       // ms relative to recording start
  diffScore: number       // 0-1 pixel diff ratio vs previous frame
  triggerType: KeyframeTrigger
  eventRef?: string       // optional: the event that triggered this keyframe
}

// ─── Transcript ───────────────────────────────────────────────────────────────

export interface TranscriptSegment {
  startTime: number   // ms relative to recording start
  endTime: number     // ms relative to recording start
  text: string
  confidence?: number
}

export interface Transcript {
  segments: TranscriptSegment[]
  language?: string
}

export type AudioIntentType = 'operation' | 'question' | 'navigation' | 'error' | 'other'

export interface AudioIntent {
  timestampMs: number
  intentText: string
  intentType: AudioIntentType
  confidence: number
}

// ─── Analysis Progress ───────────────────────────────────────────────────────

export type AnalysisStage =
  | 'uploading-audio'
  | 'transcribing-funasr'
  | 'extracting-intents'
  | 'extracting-frames'
  | 'selecting-keyframes'
  | 'transcribing-audio'
  | 'analyzing-frames'
  | 'generating-timeline'
  | 'generating-story'
  | 'generating-skill'
  | 'complete'
  | 'error'

export interface AnalysisProgress {
  sessionId: string
  stage: AnalysisStage
  stageProgress?: number    // 0-100
  stageCurrent?: number
  stageTotal?: number
  message: string
  error?: string
}

// ─── IPC Payload Types ───────────────────────────────────────────────────────

export interface StartRecordingPayload {
  skillGoal: string          // required: what skill the user wants to create
  sourceId?: string       // desktopCapturer source ID (not required in audio-only mode)
  captureAudio: boolean
  audioOnly?: boolean     // skip video capture entirely
}

export interface StopRecordingResult {
  sessionId: string
  videoPath?: string       // absent in audio-only mode
  audioPath?: string
}

export interface AppendActionEventPayload {
  type: 'action'
  data: Omit<ActionEvent['data'], 'screenshotRef'>
  captureScreenshot?: boolean
}

export interface AppendObservationEventPayload {
  type: 'observation'
  data: ObservationEvent['data']
}

export type AppendRecordingEventPayload = AppendActionEventPayload | AppendObservationEventPayload

export interface AppendRecordingEventResult {
  timestamp: number
  screenshotRef?: string
}

// ─── Skill Spec ──────────────────────────────────────────────────────────────

export type ExecutionLayer = 'api' | 'dom' | 'accessibility' | 'computer-use' | 'manual'

export interface SkillInput {
  name: string
  type: 'string' | 'number' | 'boolean' | 'file' | 'date'
  description: string
  required?: boolean
  defaultValue?: string | number | boolean
}

export interface SkillStepVerify {
  type: string
  assertion: string
}

export interface SkillExecutionRoute {
  primary: ExecutionLayer
  fallbacks: ExecutionLayer[]
}

export interface SkillStep {
  order: number
  title: string
  description: string
  narration?: string
  executionRoute: SkillExecutionRoute
  verify?: SkillStepVerify
  screenshotRef?: string
  events?: string[]
}

export interface SkillSpec {
  title: string
  version: string
  inputs: SkillInput[]
  steps: SkillStep[]
}

// ─── IPC Payload Types (continued) ───────────────────────────────────────────

export interface CreateSkillPayload {
  sessionId: string
  llmApiKey: string
  whisperApiKey: string
  llmBaseUrl?: string
  whisperBaseUrl?: string
  funasrApiKey?: string
  ossAccessKey?: string
  ossSecretKey?: string
  ossBucket?: string
  ossRegion?: string
  intentLlmApiKey?: string
  intentLlmBaseUrl?: string
  deepseekApiKey?: string
  deepseekBaseUrl?: string
  textModel?: string
  visionModel?: string
  visionBaseUrl?: string
}

export interface StorySummary {
  title: string
  goal: string
  stepCount: number
  durationLabel: string
  preview: string
}

export interface StartAnalysisPayload {
  sessionId: string
  llmApiKey: string
  whisperApiKey: string
  llmBaseUrl?: string
  whisperBaseUrl?: string
  funasrApiKey?: string
  ossAccessKey?: string
  ossSecretKey?: string
  ossBucket?: string
  ossRegion?: string
  intentLlmApiKey?: string
  intentLlmBaseUrl?: string
  deepseekApiKey?: string
  deepseekBaseUrl?: string
  textModel?: string
  visionModel?: string
  visionBaseUrl?: string
}
