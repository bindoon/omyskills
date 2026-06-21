# Roadmap: OMySkills v1.0

**Milestone:** v1.0 — 结构化采集与国内 AI Skill 生成
**Phases:** 4
**Requirements:** 19

---

## Phase 1: 国内 AI 模型栈

**Goal:** 抽象 LLM provider，接入 DeepSeek V4 Flash 与阿里云识图模型，实施 18 张图硬预算，更新设置面板。

**Requirements:** AI-01, AI-02, AI-03, AI-04, AI-05, AI-06, AI-07

**Success Criteria:**
1. 用户可在设置面板配置 DeepSeek API Key + Base URL，分析使用 `deepseek-v4-flash` 生成 timeline/story
2. 用户可配置 DashScope 视觉模型，关键帧描述走阿里云 OpenAI-compatible API
3. 单次分析会话送入 LLM 的截图不超过 18 张，超出时按优先级裁剪
4. 未配置新模型时，现有 Anthropic 路径正常工作
5. `pnpm typecheck` 通过

**Status:** Complete

---

## Phase 2: 结构化事件捕获增强

**Goal:** 扩展 action/observation 事件类型，支持 IPC 追加、action 触发截图、dual-anchor 对齐，保留录屏并行写入。

**Requirements:** CAP-01, CAP-02, CAP-03, CAP-04, CAP-05, CAP-06

**Success Criteria:**
1. `events.jsonl` 可记录 action/observation 事件，字段含 actionType、target、params、screenshotRef
2. IPC 通道可追加事件，时间戳与录制基准对齐
3. action 事件触发自动截图并写入 keyframes manifest（triggerType: action）
4. 无 keyframe 时 alignStreams 能以 event/action 为锚生成 aligned entries
5. story/timeline prompt 包含 action 事件摘要
6. 录屏 + 新事件轨道同时工作，audio-only 模式不受影响

**Status:** Complete

---

## Phase 3: 可执行 Skill 生成

**Goal:** 从 timeline/story/事件流生成 skill.md + skill.json，每步含执行路由与验证断言，UI 可查看。

**Requirements:** SKL-01, SKL-02, SKL-03, SKL-04, SKL-05, SKL-06

**Success Criteria:**
1. 分析完成后会话目录生成 `analysis/skill.md` 与 `analysis/skill.json`
2. skill.json 每步含 executionRoute（primary + fallbacks）与 verify 断言
3. Skill 生成 prompt 以语音意图为主语义源，事件/截图为辅
4. Skill 引用截图不超过 18 张
5. 用户可在 Timeline 或 History 页面查看/下载 Skill 文件

**Status:** Complete

---

## Phase 4: 端到端集成与验证

**Goal:** 串联三阶段能力，验证完整录制→分析→Skill 输出路径，修复集成问题。

**Requirements:** (集成验证，覆盖 AI/CAP/SKL 全部)

**Success Criteria:**
1. 完整录制（录屏+语音+事件）→ 分析 → timeline + story + skill 一键产出
2. DeepSeek + 阿里云视觉配置下端到端分析成功
3. action 事件出现在 skill.json 对应步骤
4. 文档与 AGENTS.md 关键约定一致
5. `pnpm typecheck` 通过，无回归

**Status:** Complete

---

## Progress

| Phase | Name | Status |
|-------|------|--------|
| 1 | 国内 AI 模型栈 | Complete |
| 2 | 结构化事件捕获增强 | Complete |
| 3 | 可执行 Skill 生成 | Complete |
| 4 | 端到端集成与验证 | Complete |
