# Phase 2: 结构化事件捕获增强 - Context

**Gathered:** 2026-06-20
**Status:** Ready for planning
**Mode:** Auto-generated (autonomous)

<domain>
## Phase Boundary

扩展 RecordingEvent 支持 action/observation，IPC 追加事件，action 触发截图，dual-anchor alignStreams。保留录屏并行。不涉及 Skill 生成。

</domain>

<decisions>
## Implementation Decisions

### 事件类型
- 新增 `ActionEvent` type: `action` | `observation`
- action data: actionType, target, params?, result?, screenshotRef?, source (`human` | `computer-use`)
- 扩展 `KeyframeTrigger` 加 `'action'`

### IPC
- 新增 `IPC.APPEND_RECORDING_EVENT` channel
- handler 写入 events.jsonl，可选触发 `captureAndSaveScreenshot` 保存 action_<ms>.jpg

### 对齐
- `alignStreams` 增加 event-anchor 模式：无 keyframe 时以 action/event 时间戳建锚
- `AlignedEntry` 可选无 keyframe

### 分析消费
- `formatDetailedEventSummary` 处理 action 字段
- `buildStoryMoments` 已 merge events，新类型自动进入

</decisions>

<code_context>
## Existing Code Insights

- `event-collector.ts` — emit() 写 NDJSON
- `handlers.ts` — captureAndSaveScreenshot 可复用
- `data-aligner.ts` — keyframe-anchored only
- `shared/types.ts` — RecordingEvent union

</code_context>
