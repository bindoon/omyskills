---
phase: 01-domestic-ai-stack
plan: 01
subsystem: analysis
tags: [llm, deepseek, dashscope, vision, frame-budget]
status: complete
---

# Phase 1 Plan 01: 国内 AI 模型栈 Summary

**One-liner:** LLM provider 抽象 + DeepSeek 文本 / DashScope 视觉 + 18 图硬预算，RecordingPage 可配置并向后兼容 Anthropic 路径。

## 完成内容

### 1. LLM Provider 抽象（AI-01）
- 新增 `desktop/src/main/analysis/llm-provider.ts`
- 支持 `anthropic`（Messages API）与 `openai-compatible`（Chat Completions，含 `image_url` base64 视觉）
- `llm-client.ts` 与 `intent-extractor.ts` 统一走 provider，移除重复 HTTP 实现

### 2. DeepSeek 文本模型（AI-02）
- 新增 `llm-config-resolver.ts` 解析文本配置
- 有 `deepseekApiKey` 时，timeline / story / intent 默认使用 `deepseek-v4-flash`（可配置 `textModel`）
- 无 DeepSeek 配置时回退 `llmApiKey`（Anthropic）

### 3. DashScope 视觉模型（AI-03）
- 当 `funasrApiKey`（DashScope）+ `visionModel` 同时配置时，`describeFrame` 走 compatible-mode
- 默认 Base URL：`https://dashscope.aliyuncs.com/compatible-mode/v1`
- 无视觉配置时回退 Anthropic 或跳过识图

### 4. 18 图硬预算（AI-04 / AI-05）
- 新增 `frame-budget.ts`：`MAX_ANALYSIS_FRAMES = 18`
- `selectFramesForAnalysis(keyframes, intents, events)` 按优先级裁剪：intent > action > event > visual > manual > fallback
- 在 `pipeline.ts` 的 `describeFrame` 循环前应用；manifest 仍保留全部 keyframes

### 5. RecordingPage 设置（AI-06）
- 新增 localStorage：`omyskills_deepseek_api_key`、`omyskills_deepseek_base_url`、`omyskills_text_model`、`omyskills_vision_model`、`omyskills_vision_base_url`
- 透传 `StartAnalysisPayload` → IPC → `AnalysisConfig`

### 6. 向后兼容（AI-07）
- 无 DeepSeek / 视觉模型配置时，行为与改动前一致（Anthropic + 现有 FunASR/Whisper 路径）
- 警告文案：Anthropic 或 DeepSeek 任一 Key 即可启用 AI 分析

## 关键文件

| 文件 | 变更 |
|------|------|
| `llm-provider.ts` | 新增 — 双 transport |
| `llm-config-resolver.ts` | 新增 — 配置解析 |
| `frame-budget.ts` | 新增 — 18 图选取 |
| `llm-client.ts` | 重构 — 使用 provider |
| `intent-extractor.ts` | 重构 — 使用 provider |
| `pipeline.ts` | 预算裁剪 + 分层 text/vision 配置 |
| `types.ts` | `StartAnalysisPayload` 扩展、`action` trigger |
| `handlers.ts` | 透传新字段 |
| `RecordingPage.tsx` | 国内模型设置面板 |

## 验证

- `pnpm typecheck` — PASSED

## Deviations from Plan

None — 按 CONTEXT 与需求实现。

## Self-Check: PASSED

- `llm-provider.ts` — FOUND
- `frame-budget.ts` — FOUND
- `llm-config-resolver.ts` — FOUND
- `pnpm typecheck` — PASSED
