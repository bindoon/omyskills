// IPC channel names as constants — used in both main and renderer

export const IPC = {
  // Recording
  GET_SOURCES: 'recording:get-sources',
  START_RECORDING: 'recording:start',
  STOP_RECORDING: 'recording:stop',
  GET_RECORDING_STATUS: 'recording:get-status',
  SCREENSHOT_TAKEN: 'recording:screenshot-taken',  // main → renderer push
  APPEND_RECORDING_EVENT: 'recording:append-event',

  // Permissions
  CHECK_PERMISSIONS: 'permissions:check',
  OPEN_PERMISSIONS: 'permissions:open-system-settings',

  // Analysis
  START_ANALYSIS: 'analysis:start',
  ANALYSIS_PROGRESS: 'analysis:progress',   // main → renderer push event

  // Sessions / Storage
  LIST_SESSIONS: 'sessions:list',
  GET_SESSION: 'sessions:get',
  DELETE_SESSION: 'sessions:delete',
  UPDATE_SESSION_TITLE: 'sessions:update-title',

  // Timeline
  GET_TIMELINE: 'timeline:get',
  SAVE_TIMELINE: 'timeline:save',
  GET_STORY: 'story:get',
  GET_STORY_SUMMARY: 'story:get-summary',
  SAVE_STORY: 'story:save',
  GET_SKILL: 'skill:get',
  CREATE_SKILL: 'skill:create',
  OPEN_SKILL_JSON: 'skill:open-json',
  GET_KEYFRAMES: 'timeline:get-keyframes',
  GET_SESSION_ASSET: 'timeline:get-session-asset',

  // Dev
  GET_DEV_CREDENTIALS: 'dev:get-credentials',

  // Shell
  OPEN_DIRECTORY: 'shell:open-directory',
} as const

export type IpcChannels = typeof IPC
