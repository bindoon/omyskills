# Skill Creator（OMySkills 版）

将一次工作流录制（timeline.md + story.md + 技能目标）转化为可安装的 Agent Skill 包。

## 何时使用

- 用户已完成录制，且 story.md 已生成
- 用户点击「开始创作记忆技能」
- 需要产出带 YAML frontmatter 的 `SKILL.md` 及配套 `skill.json`

## 输入

1. **技能目标** — 录制前用户填写的目标描述
2. **timeline.md** — 原始结构化记录（事件、转写、关键帧引用）
3. **story.md** — AI 生成的可读流程叙述
4. **关键帧列表** — `analysis/keyframes/` 下的截图文件名（最多 18 张）

## 输出格式

在 `analysis/skills/<skill-slug>/` 下生成：

```
<skill-slug>/
├── SKILL.md      # YAML frontmatter (name, description) + 操作指令
└── skill.json    # 机器可读步骤 spec（与 analysis/skill.json 同步）
```

同时在 `analysis/` 根目录保留：
- `skill.md` — 人类可读的 Skill 文档
- `skill.json` — 自动化运行时使用的 spec

## SKILL.md 结构

```markdown
---
name: <kebab-case-skill-name>
description: <何时触发、做什么；描述要略「主动」，便于 Agent 正确选用>
---

# <中文技能标题>

## 适用场景
（从技能目标 + story 提炼）

## 前置条件
（账号、权限、工具）

## 输入变量
（如有）

## 操作步骤
（从 story 步骤转化，每步含执行方式、验证、规则/判断）

## 验证清单
（逐步验收条件）

## 注意事项
（易错点、需人工判断的步骤）
```

## 生成原则

1. **语音意图优先** — story 中的口述规则、条件判断必须保留到 Skill 步骤
2. **执行分层** — 每步标注 executionRoute：api → dom → accessibility → computer-use → manual
3. **截图预算** — 全 Skill 最多引用 18 张 keyframes，优先覆盖决策点与表单步骤
4. **可执行性** — 步骤描述应足够具体，让 Agent 或 RPA 能按序执行
5. **中文为主** — 面向中国企业岗位用户

## 质量检查

- [ ] name 为 kebab-case，≤64 字符
- [ ] description 包含触发场景关键词
- [ ] 每步有明确操作说明
- [ ] 条件分支写在「规则/判断」
- [ ] skill.json steps 与 SKILL.md 步骤一一对应
