---
phase: 03-skill-generation
plan: 03
subsystem: analysis
tags: [skill, llm, pipeline, electron, markdown, json-spec]

requires:
  - phase: 02-structured-capture
    provides: action/observation events, storySignalLines, aligned streams
provides:
  - SkillSpec types (SkillStep, SkillInput, ExecutionLayer)
  - generateSkill() LLM step producing skill.md + skill.json
  - Pipeline Step 9 after story generation
  - TimelinePage Skill tab with skill.md preview and skill.json opener
affects: [exec-runtime, deploy-export]

tech-stack:
  added: []
  patterns:
    - "Dual-output LLM parse: ===SKILL_JSON=== / ===SKILL_MD=== delimiters"
    - "Screenshot budget enforced at spec normalization (max 18)"
    - "Local fallback buildLocalSkill from storySignalLines"

key-files:
  created: []
  modified:
    - desktop/src/shared/types.ts
    - desktop/src/main/storage/file-store.ts
    - desktop/src/main/analysis/llm-client.ts
    - desktop/src/main/analysis/pipeline.ts
    - desktop/src/shared/ipc-channels.ts
    - desktop/src/main/ipc/handlers.ts
    - desktop/src/renderer/src/pages/TimelinePage.tsx
    - desktop/src/renderer/src/pages/TimelinePage.css

key-decisions:
  - "Single LLM call outputs both skill.json and skill.md via delimiter sections"
  - "Screenshot refs limited to framesForAnalysis budget (≤18) from frame-budget.ts"
  - "Voice intent primary in prompt; events/screenshots as supporting evidence"
  - "TimelinePage uses document tabs: story / skill / timeline"

patterns-established:
  - "Skill artifacts live in analysis/skill.md and analysis/skill.json"
  - "Each SkillStep carries executionRoute { primary, fallbacks } and optional verify"

requirements-completed: [SKL-01, SKL-02, SKL-03, SKL-04, SKL-05, SKL-06]

duration: 25min
completed: 2026-06-20
status: complete
---

# Phase 3: 可执行 Skill 生成 Summary

**story 之后自动生成 skill.md + skill.json，含 executionRoute 降级路径与 verify 断言，TimelinePage 可预览**

## Performance

- **Duration:** ~25 min
- **Started:** 2026-06-20T00:00:00Z
- **Completed:** 2026-06-20T00:25:00Z
- **Tasks:** 4
- **Files modified:** 8

## Accomplishments

- 新增 `SkillSpec` / `SkillStep` / `SkillInput` / `ExecutionLayer` 类型定义
- `generateSkill()` 从 story + storySignalLines 生成人类可审阅 skill.md 与机器可执行 skill.json
- 流水线 Step 9 在 story 之后写入 `analysis/skill.md` 和 `analysis/skill.json`
- TimelinePage 增加 Skill 标签页、Markdown 预览及「打开 skill.json」按钮
- 截图引用受 `framesForAnalysis` 预算约束，最多 18 张

## Task Commits

1. **Task 1: Skill 类型与路径** - `ea0a4d7` (feat)
2. **Task 2: generateSkill LLM 逻辑** - `ad3a9db` (feat)
3. **Task 3: Pipeline 集成** - `9e54b20` (feat)
4. **Task 4: IPC + TimelinePage UI** - `26e834c` (feat)

## Files Created/Modified

- `desktop/src/shared/types.ts` - SkillSpec 相关类型
- `desktop/src/main/storage/file-store.ts` - skill.md / skill.json 路径 helper
- `desktop/src/main/analysis/llm-client.ts` - generateSkill、parseSkillResponse、buildLocalSkill
- `desktop/src/main/analysis/pipeline.ts` - Step 9 调用与持久化
- `desktop/src/shared/ipc-channels.ts` - GET_SKILL、OPEN_SKILL_JSON
- `desktop/src/main/ipc/handlers.ts` - Skill IPC handlers
- `desktop/src/renderer/src/pages/TimelinePage.tsx` - Skill 标签与预览
- `desktop/src/renderer/src/pages/TimelinePage.css` - 文档标签样式

## Decisions Made

- 使用 `===SKILL_JSON===` / `===SKILL_MD===` 分隔符单次 LLM 调用产出双格式，解析失败时回退 `buildLocalSkill`
- 截图白名单来自 `selectFramesForAnalysis` 结果，与 Phase 1 帧预算一致
- Skill 编辑暂不支持（只读预览），story 编辑逻辑保持不变

## Deviations from Plan

None - plan executed exactly as written.

## Issues Encountered

None

## User Setup Required

None - reuses existing text LLM config (DeepSeek / Anthropic).

## Next Phase Readiness

- Skill spec 已生成，后续 EXEC 里程碑可实现运行时按 executionRoute 执行
- 可考虑 HistoryPage 列表展示 Skill 状态（当前 TimelinePage 已满足 SKL-06）

---
*Phase: 03-skill-generation*
*Completed: 2026-06-20*

## Self-Check: PASSED
