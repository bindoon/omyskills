---
phase: 02-structured-capture
plan: 02
subsystem: recording
tags: [ipc, events, keyframes, alignment, action, observation]

# Dependency graph
requires:
  - phase: 01-domestic-ai-stack
    provides: frame-budget action trigger priority, analysis pipeline
provides:
  - ActionEvent and ObservationEvent types in shared/types
  - IPC.APPEND_RECORDING_EVENT for runtime event append
  - action_<ms>.jpg auto-screenshot with triggerType action
  - dual-anchor alignStreams for event-only anchors
  - pipeline/LLM action event summaries in story and timeline
affects:
  - 03-skill-generation
  - 04-e2e-integration

# Tech tracking
tech-stack:
  added: []
  patterns:
    - "Parallel event track: events.jsonl + video write independently"
    - "Dual-anchor alignment: keyframe first, action/observation fallback"

key-files:
  created: []
  modified:
    - desktop/src/shared/types.ts
    - desktop/src/shared/ipc-channels.ts
    - desktop/src/main/recording/event-collector.ts
    - desktop/src/main/ipc/handlers.ts
    - desktop/src/main/processing/data-aligner.ts
    - desktop/src/main/analysis/pipeline.ts
    - desktop/src/main/analysis/llm-client.ts

key-decisions:
  - "action 默认 captureScreenshot=true，可通过 payload 关闭"
  - "event-anchor 仅用于 action/observation，避免 url/window 噪声锚点"
  - "saveScreenshotKeyframe 复用 manual/action 截图写入逻辑"

patterns-established:
  - "AppendRecordingEventPayload 联合类型区分 action/observation"
  - "AlignedEntry.keyframe 可选，支持无截图锚点"

requirements-completed: [CAP-01, CAP-02, CAP-03, CAP-04, CAP-05, CAP-06]

# Metrics
duration: 15min
completed: 2026-06-20
status: complete
---

# Phase 2: 结构化事件捕获增强 Summary

**action/observation 事件类型 + IPC 追加 + action 自动截图 + dual-anchor 对齐，分析 pipeline 可消费结构化操作语义**

## Performance

- **Duration:** ~15 min
- **Started:** 2026-06-20T00:00:00Z
- **Completed:** 2026-06-20T00:15:00Z
- **Tasks:** 6
- **Files modified:** 7

## Accomplishments

- **CAP-01:** `ActionEvent` / `ObservationEvent` 加入 `RecordingEvent` 联合类型，`KeyframeTrigger` 含 `'action'`
- **CAP-02:** `IPC.APPEND_RECORDING_EVENT` 追加 NDJSON，时间戳相对 `baseTimestamp`
- **CAP-03:** action 默认触发 `action_<ms>.jpg` 截图并写入 manifest（`triggerType: 'action'`），`screenshotRef` 回写事件
- **CAP-04:** `alignStreams` dual-anchor — keyframe 优先，无近邻 keyframe 时以 action/observation 建锚
- **CAP-05:** `formatDetailedEventSummary` / story 标题与摘要 / `generateTimeline` prompt 支持 action/observation
- **CAP-06:** 录屏路径未改动，EventCollector 并行写入 events.jsonl

## Task Commits

1. **Structured capture implementation** - `17fff39` (feat)

**Plan metadata:** skipped (commit_docs disabled)

## Files Created/Modified

- `desktop/src/shared/types.ts` — ActionEvent、ObservationEvent、AppendRecordingEventPayload
- `desktop/src/shared/ipc-channels.ts` — APPEND_RECORDING_EVENT
- `desktop/src/main/recording/event-collector.ts` — 公开 appendEvent()
- `desktop/src/main/ipc/handlers.ts` — IPC handler + saveScreenshotKeyframe 复用
- `desktop/src/main/processing/data-aligner.ts` — dual-anchor 对齐
- `desktop/src/main/analysis/pipeline.ts` — action/observation 摘要与 story 增强
- `desktop/src/main/analysis/llm-client.ts` — timeline prompt 含 Actions/Observations

## Decisions Made

- action 截图默认开启，`captureScreenshot: false` 可跳过
- event-anchor 限定 action/observation，避免 window/url _poll 事件产生过多锚点
- 截图 helper 统一 manual/action 前缀与 manifest 写入

## Deviations from Plan

None - plan executed exactly as written.

## Issues Encountered

None

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- 事件流已具备结构化 action/observation 语义，可供 Phase 3 Skill 生成消费
- Renderer 侧尚未集成 UI 调用 `APPEND_RECORDING_EVENT`（IPC 已就绪，computer-use 集成可后续接入）

## Self-Check: PASSED

- FOUND: desktop/src/shared/types.ts
- FOUND: desktop/src/main/ipc/handlers.ts
- FOUND: desktop/src/main/processing/data-aligner.ts
- FOUND: commit 17fff39

---
*Phase: 02-structured-capture*
*Completed: 2026-06-20*
