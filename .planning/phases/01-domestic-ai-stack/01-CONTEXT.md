# Phase 1: 国内 AI 模型栈 - Context

**Gathered:** 2026-06-20
**Status:** Ready for planning
**Mode:** Auto-generated (autonomous, discuss skipped)

<domain>
## Phase Boundary

抽象 LLM provider，接入 DeepSeek V4 Flash 与阿里云 DashScope 识图模型，实施 18 张图硬预算，更新 RecordingPage 设置面板。不改动事件采集或 Skill 生成逻辑（留给 Phase 2/3）。

</domain>

<decisions>
## Implementation Decisions

### Provider 抽象
- 新增 `llm-provider.ts`（或等价模块），支持 `anthropic` 与 `openai-compatible` 两种 transport
- OpenAI-compatible 用于 DeepSeek 文本生成和 DashScope 视觉（`https://dashscope.aliyuncs.com/compatible-mode/v1` 或 `https://api.deepseek.com`）
- 保留现有 Anthropic 路径为默认 fallback

### 模型默认值
- 文本强模型：`deepseek-v4-flash`（timeline, story, intent, skill）
- 视觉快模型：`qwen3-vl-flash`（frame description）；可配置为 `qwen3.6-flash`
- intent-extractor 从独立 Anthropic-only 改为复用 provider 抽象

### 18 图预算
- 常量 `MAX_ANALYSIS_FRAMES = 18`
- 选取函数 `selectFramesForAnalysis(keyframes, intents, events)` 按优先级排序后 slice
- 在 `describeFrame` 循环前应用，manifest 仍保留全部 keyframes 供 UI 回放

### 设置面板
- 新增 localStorage keys：`omyskills_deepseek_api_key`, `omyskills_deepseek_base_url`, `omyskills_vision_model`, `omyskills_text_model`
- 透传 `StartAnalysisPayload` → `AnalysisConfig`

### 向后兼容
- 无 DeepSeek key 时继续用 `llmApiKey`（Anthropic）
- 无 DashScope vision 配置时 frame description 走 Anthropic 或跳过

</decisions>

<code_context>
## Existing Code Insights

- `desktop/src/main/analysis/llm-client.ts` — Anthropic-only，`describeFrame`/`generateTimeline`/`generateStory`
- `desktop/src/main/analysis/intent-extractor.ts` — 独立 Anthropic HTTP
- `desktop/src/main/analysis/pipeline.ts` — `describeFrame` 循环遍历全部 keyframes
- `desktop/src/renderer/src/pages/RecordingPage.tsx` — 设置面板与 localStorage
- `desktop/src/shared/types.ts` — `StartAnalysisPayload`, `AnalysisConfig`

</code_context>

<specifics>
## Specific Ideas

- DashScope 视觉用 base64 image_url 格式（OpenAI compatible）
- DeepSeek base URL 默认 `https://api.deepseek.com`
- 图片预算在 intent 提取之后、describeFrame 之前应用

</specifics>

<deferred>
## Deferred Ideas

- Skill 生成（Phase 3）
- action/observation 事件（Phase 2）
- 批量 vision API（一次请求多图）— 后续优化

</deferred>
