# Requirements: OMySkills

**Defined:** 2026-06-20
**Core Value:** 语音意图 + 结构化事件 → 可治理的企业级 Skill

## v1 Requirements

### AI 模型栈 (AI)

- [x] **AI-01**: 分析流水线支持 OpenAI-compatible LLM provider（非仅 Anthropic Messages API）
- [x] **AI-02**: 用户可配置 DeepSeek V4 Flash（`deepseek-v4-flash`）作为 timeline/story/intent/skill 文本生成模型
- [x] **AI-03**: 用户可配置阿里云 DashScope 识图模型（`qwen3-vl-flash` 或 `qwen3.6-flash`）作为关键帧描述模型
- [x] **AI-04**: 分析流水线对关键帧识图实施硬预算，单次会话最多 18 张图片进入 LLM
- [x] **AI-05**: 图片选取按优先级裁剪：意图点 > action 截图 > 事件截图 > 视觉 diff > 手动截图
- [x] **AI-06**: RecordingPage 设置面板新增 DeepSeek / DashScope 视觉模型配置项并持久化到 localStorage
- [x] **AI-07**: 无新模型配置时，现有 Anthropic/Whisper/FunASR 路径行为不变（向后兼容）

### 结构化采集 (CAP)

- [x] **CAP-01**: `RecordingEvent` 类型扩展支持 `action` 与 `observation` 事件（含 actionType、target、params、result、screenshotRef）
- [x] **CAP-02**: 录制期间可通过 IPC 追加 action/observation 事件到 `events.jsonl`，时间戳与 `baseTimestamp` 对齐
- [x] **CAP-03**: action 发生时自动触发截图，保存为 `action_<ms>.jpg` 并写入 keyframes manifest（triggerType: `action`）
- [x] **CAP-04**: `alignStreams` 支持 dual-anchor：keyframe 优先，无图时以 action/event 为锚点
- [x] **CAP-05**: `buildStoryMoments` 与 LLM prompt 能消费新 action/observation 事件类型
- [x] **CAP-06**: 连续录屏路径保留，新事件轨道与 video 并行写入，不互斥

### Skill 生成 (SKL)

- [x] **SKL-01**: 分析流水线在 timeline/story 之后生成 `skill.md`（人类可审阅的操作规程文档）
- [x] **SKL-02**: 同时生成 `skill.json`（机器可执行的 Skill spec，含步骤、输入变量、验证断言）
- [x] **SKL-03**: 每个步骤标注理想执行方式：`api` | `dom` | `accessibility` | `computer-use` | `manual` 及降级路径
- [x] **SKL-04**: Skill spec 融合语音意图（规则/判断/例外）与结构化事件证据，不仅依赖截图推断
- [x] **SKL-05**: Skill 输出引用最多 18 张关键截图作为步骤证据
- [x] **SKL-06**: TimelinePage 或 HistoryPage 可查看生成的 skill.md / skill.json

## v2 Requirements

### 执行层

- **EXEC-01**: Skill 运行时按路由优先级执行（API → DOM → Accessibility → Computer Use）
- **EXEC-02**: Chrome 插件 DOM 事件采集
- **EXEC-03**: Accessibility Tree 读取（macOS/Windows native helper）

### 企业部署

- **DEPLOY-01**: Skill 包导出与客户侧私有化部署
- **DEPLOY-02**: 知识库/模型网关/更新注册表三根钩子

## Out of Scope

| Feature | Reason |
|---------|--------|
| Computer Use 执行器实现 | 本里程碑只生成 spec，不实现运行时 |
| Chrome 插件 DOM 采集 | 桌面端事件扩展优先，浏览器插件后续里程碑 |
| 移除连续录屏 | 录屏保留为证据轨道 |
| 实时转写 | FunASR 异步模式已满足 |
| Skill 客户侧运行时 | 后续里程碑 |

## Traceability

| Requirement | Phase | Status |
|-------------|-------|--------|
| AI-01 | Phase 1 | Complete |
| AI-02 | Phase 1 | Complete |
| AI-03 | Phase 1 | Complete |
| AI-04 | Phase 1 | Complete |
| AI-05 | Phase 1 | Complete |
| AI-06 | Phase 1 | Complete |
| AI-07 | Phase 1 | Complete |
| CAP-01 | Phase 2 | Complete |
| CAP-02 | Phase 2 | Complete |
| CAP-03 | Phase 2 | Complete |
| CAP-04 | Phase 2 | Complete |
| CAP-05 | Phase 2 | Complete |
| CAP-06 | Phase 2 | Complete |
| SKL-01 | Phase 3 | Complete |
| SKL-02 | Phase 3 | Complete |
| SKL-03 | Phase 3 | Complete |
| SKL-04 | Phase 3 | Complete |
| SKL-05 | Phase 3 | Complete |
| SKL-06 | Phase 3 | Complete |

**Coverage:**
- v1 requirements: 19 total
- Mapped to phases: 19
- Unmapped: 0 ✓

---
*Requirements defined: 2026-06-20*
*Last updated: 2026-06-20 after Phase 4 E2E integration*
