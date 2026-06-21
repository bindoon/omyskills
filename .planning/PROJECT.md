# OMySkills

## What This Is

OMySkills 是一款面向中国中小企业的 AI 工作流自动化平台。用户通过录屏 + 语音旁白 + 结构化事件捕获业务流程，AI 生成 timeline/story，再倒推生成可私有化部署的 Skill。桌面端（Electron）负责采集与分析，Skill 最终运行在客户基础设施内。

## Core Value

让用户「录一遍屏、讲清楚为什么这么做」，就能生成可审阅、可执行、可治理的企业级 Skill——语音意图轨道是核心差异化，不能丢。

## Business Context

- **Customer**: 中国 SMB 非技术岗位（财务、运营、行政）及为其做 AI 落地的咨询顾问
- **Revenue model**: 一次性 Skill 交付费 + 年度维护订阅（知识库/模型网关/更新注册表）
- **Success metric**: 从一次录制到可执行 Skill 的端到端成功率与人工修订量
- **Strategy notes**: 对标 Codex Record & Replay，但强调语音旁白、结构化事件、私有化部署

## Requirements

### Validated

- ✓ 录屏 + 独立音频轨道 — desktop MVP
- ✓ 仅录音模式 + 手动截图（⌘⇧S） — desktop MVP
- ✓ 结构化事件采集（URL/窗口/文件 → events.jsonl） — desktop MVP
- ✓ FunASR 音频驱动分析 + 意图提取 — audio-driven-analysis
- ✓ Timeline / Story 文档生成 — desktop MVP
- ✓ 视觉关键帧 + 对齐流水线 — desktop MVP

### Active

- [ ] 国内 AI 模型栈（DeepSeek V4 Flash + 阿里云识图 + 18 张图预算）
- [ ] 结构化 action/observation 事件捕获增强
- [ ] 可执行 Skill spec 生成（含分层执行路由）
- [ ] 分析流水线端到端集成

### Out of Scope

- Computer Use 执行器本体 — 本里程碑只生成 Skill spec 与路由标注，不实现运行时
- Chrome 插件 DOM 采集 — 后续里程碑；本里程碑先做桌面端事件扩展
- 客户侧 Skill 运行时部署 — 后续里程碑
- 移除连续录屏 — 录屏保留为证据轨道，不做替代

## Context

- 现有分析流水线以 keyframe 为锚（`alignStreams`），audio-only 分支已验证
- `llm-client.ts` 硬编码 Anthropic Messages API，需抽象为 OpenAI-compatible provider
- 探索结论：Codex Record & Replay 无语音轨道、强依赖 Computer Use；OMySkills 差异化在语音 + 结构化事件 + 私有化
- 图片预算：硬上限 18 张，优先意图点 > action 截图 > 事件截图 > 视觉 diff

## Constraints

- **Tech stack**: TypeScript strict, Electron, sql.js, IPC 常量模式 — 不可破坏
- **Models**: DeepSeek `deepseek-v4-flash`（文本）；阿里云 `qwen3-vl-flash` 或 `qwen3.6-flash`（识图）
- **Security**: API Key 存 renderer localStorage，不写入主进程持久化
- **Compatibility**: FunASR/Whisper fallback 路径必须保留

## Key Decisions

| Decision | Rationale | Outcome |
|----------|-----------|---------|
| 录屏保留，结构化事件为增强轨道 | ground truth + 回放 + 审计；event-first 渐进演进 | — Pending |
| Computer Use 仅作执行层兜底 | 成本/延迟/鲁棒性不如 API/DOM | — Pending |
| 18 张图硬预算 | 控制 token 与成本 | — Pending |
| DeepSeek V4 Flash 负责文本生成 | 国内模型、成本可控 | — Pending |

## Current Milestone: v1.0 结构化采集与国内 AI Skill 生成

**Goal:** 在保留录屏的前提下，接入国内 AI 模型栈、增强结构化事件捕获、生成带执行路由的可执行 Skill spec。

**Target features:**
- 国内 AI 模型切换（DeepSeek + 阿里云识图 + 18 图预算）
- 结构化 action/observation 事件扩展与对齐增强
- 从 timeline/story 生成可执行 Skill spec（对标并超越 Codex Record & Replay）

## Evolution

This document evolves at phase transitions and milestone boundaries.

**After each phase transition** (via `/gsd-transition`):
1. Requirements invalidated? → Move to Out of Scope with reason
2. Requirements validated? → Move to Validated with phase reference
3. New requirements emerged? → Add to Active
4. Decisions to log? → Add to Key Decisions
5. "What This Is" still accurate? → Update if drifted

**After each milestone** (via `/gsd-complete-milestone`):
1. Full review of all sections
2. Core Value check — still the right priority?
3. Audit Out of Scope — reasons still valid?
4. Update Context with current state

---
*Last updated: 2026-06-20 after milestone v1.0 start*
