# Phase 3: 可执行 Skill 生成 - Context

**Gathered:** 2026-06-20
**Status:** Ready for planning
**Mode:** Auto-generated (autonomous)

<domain>
## Phase Boundary

在 timeline/story 生成后，新增 generateSkill 步骤，输出 analysis/skill.md 和 analysis/skill.json。每步含 executionRoute 与 verify 断言。TimelinePage 可查看。

</domain>

<decisions>
## Implementation Decisions

### skill.json schema
```typescript
interface SkillSpec {
  title: string
  version: string
  inputs: SkillInput[]
  steps: SkillStep[]
}
interface SkillStep {
  order: number
  title: string
  description: string
  narration?: string
  executionRoute: { primary: ExecutionLayer; fallbacks: ExecutionLayer[] }
  verify?: { type: string; assertion: string }
  screenshotRef?: string
  events?: string[]
}
type ExecutionLayer = 'api' | 'dom' | 'accessibility' | 'computer-use' | 'manual'
```

### skill.md
- 人类可审阅的中文操作规程，引用 keyframes 相对路径
- 由 DeepSeek/强模型从 storySignalLines + aligned + events 生成

### 生成时机
- pipeline.ts Step 8，在 generateStory 之后
- 使用 text LlmConfig（DeepSeek 优先）

### UI
- TimelinePage 增加 Skill 标签或折叠区，显示 skill.md 预览，提供打开 skill.json 链接

### 对标 Codex
- 输出 when-to-use, inputs, steps, verify — 但额外含 executionRoute 和语音意图

</decisions>

<code_context>
- llm-client.ts — 参考 generateStory prompt 风格
- pipeline.ts — 插入 generateSkill 步骤
- file-store.ts — getSessionAnalysisDir paths
- TimelinePage.tsx — 展示 timeline，扩展 skill 区

</code_context>
