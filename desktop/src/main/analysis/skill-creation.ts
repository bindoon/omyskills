import { readFile } from 'fs/promises'
import { existsSync } from 'fs'
import { join } from 'path'
import { app } from 'electron'
import { mkdir, writeFile } from 'fs/promises'
import { resolveLlmSettings, type AnalysisLlmInput } from './llm-config-resolver'
import {
  generateSkill,
  saveSkill,
  saveSkillSpec,
  type GenerateSkillResult
} from './llm-client'
import {
  getSessionStoryPath,
  getSessionTimelinePath,
  getSessionSkillGoalPath,
  getSessionSkillPath,
  getSessionSkillJsonPath,
  getSessionSkillPackageDir,
  getSessionKeyframesManifestPath
} from '../storage/file-store'
import type { Keyframe } from '@shared/types'

export type SkillCreationConfig = AnalysisLlmInput & {
  llmApiKey: string
  whisperApiKey: string
}

function getBundledSkillCreatorPath(): string {
  return join(app.getAppPath(), 'skills', 'skill-creator', 'SKILL.md')
}

function slugifySkillName(title: string): string {
  const ascii = title
    .toLowerCase()
    .replace(/[^\w\u4e00-\u9fff]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
  return ascii || `skill-${Date.now()}`
}

function buildSkillCreatorFrontmatter(opts: {
  slug: string
  title: string
  description: string
}): string {
  return `---
name: ${opts.slug}
description: ${opts.description.replace(/\n/g, ' ')}
---

`
}

export async function runSkillCreation(opts: {
  sessionId: string
  skillGoal: string
  durationMs: number
  config: SkillCreationConfig
  onProgress?: (message: string) => void
}): Promise<GenerateSkillResult> {
  const { sessionId, skillGoal, durationMs, config, onProgress } = opts
  const emit = (msg: string): void => { onProgress?.(msg) }

  const storyPath = getSessionStoryPath(sessionId)
  if (!existsSync(storyPath)) {
    throw new Error('尚未生成 story.md，请先配置 AI 并完成流程理解步骤')
  }

  const storyMarkdown = await readFile(storyPath, 'utf-8')
  const timelineMarkdown = existsSync(getSessionTimelinePath(sessionId))
    ? await readFile(getSessionTimelinePath(sessionId), 'utf-8')
    : ''

  let skillCreatorGuide = ''
  const creatorPath = getBundledSkillCreatorPath()
  if (existsSync(creatorPath)) {
    skillCreatorGuide = await readFile(creatorPath, 'utf-8')
  }

  let keyframes: Keyframe[] = []
  const manifestPath = getSessionKeyframesManifestPath(sessionId)
  if (existsSync(manifestPath)) {
    keyframes = JSON.parse(await readFile(manifestPath, 'utf-8')) as Keyframe[]
  }
  const availableScreenshots = keyframes.map((kf) => kf.filename)

  const llmSettings = resolveLlmSettings(config)
  if (!llmSettings.hasTextLlm || !llmSettings.textConfig) {
    throw new Error('未配置文本模型 API Key，无法创作 Skill')
  }

  emit('正在读取 skill-creator 规范...')
  emit('正在生成可执行 Skill...')

  const enrichedStory = [
    `## 技能目标（录制前用户输入）\n${skillGoal}`,
    timelineMarkdown ? `\n## 原始 timeline 参考\n${timelineMarkdown.slice(0, 12000)}` : '',
    `\n## 流程故事\n${storyMarkdown}`
  ].join('\n')

  const skillResult = await generateSkill({
    sessionTitle: skillGoal,
    durationMs,
    storyMarkdown: enrichedStory,
    storySignalLines: [],
    availableScreenshots,
    config: llmSettings.textConfig,
    skillCreatorGuide
  })

  await saveSkill(getSessionSkillPath(sessionId), skillResult.skillMd)
  await saveSkillSpec(getSessionSkillJsonPath(sessionId), skillResult.skillSpec)

  const slug = slugifySkillName(skillResult.skillSpec.title || skillGoal)
  const packageDir = join(getSessionSkillPackageDir(sessionId), slug)
  await mkdir(packageDir, { recursive: true })

  const description = skillResult.skillSpec.title
    ? `${skillGoal}。${skillResult.skillSpec.title}`
    : skillGoal

  const skillCreatorMd = buildSkillCreatorFrontmatter({
    slug,
    title: skillResult.skillSpec.title,
    description
  }) + skillResult.skillMd

  await writeFile(join(packageDir, 'SKILL.md'), skillCreatorMd, 'utf-8')
  await writeFile(
    join(packageDir, 'skill.json'),
    JSON.stringify(skillResult.skillSpec, null, 2),
    'utf-8'
  )

  emit('Skill 创作完成')
  return skillResult
}

export async function readSkillGoal(sessionId: string): Promise<string> {
  const goalPath = getSessionSkillGoalPath(sessionId)
  if (existsSync(goalPath)) {
    return (await readFile(goalPath, 'utf-8')).trim()
  }
  return ''
}
