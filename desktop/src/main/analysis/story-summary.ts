export interface StorySummary {
  title: string
  goal: string
  stepCount: number
  durationLabel: string
  preview: string
}

export function parseStorySummary(markdown: string): StorySummary {
  const lines = markdown.split('\n')
  const titleMatch = markdown.match(/^#\s+(.+)$/m)
  const title = titleMatch?.[1]?.replace(/^操作流程：/, '').trim() ?? '未命名流程'

  let goal = ''
  const goalIndex = lines.findIndex((l) => l.trim() === '## 流程目标')
  if (goalIndex >= 0) {
    const goalLines: string[] = []
    for (let i = goalIndex + 1; i < lines.length; i++) {
      const line = lines[i].trim()
      if (line.startsWith('## ') || line === '---') break
      if (line && !line.startsWith('>')) goalLines.push(line)
    }
    goal = goalLines.join(' ').trim()
  }

  const stepCount = (markdown.match(/^###\s+步骤\s+\d+/gm) ?? []).length

  const metaMatch = markdown.match(/录制时长：([^|>]+)/)
  const durationLabel = metaMatch?.[1]?.trim() ?? '—'

  const preview = goal || extractPreviewParagraph(markdown)

  return { title, goal, stepCount, durationLabel, preview }
}

function extractPreviewParagraph(markdown: string): string {
  const body = markdown
    .replace(/^#.+$/m, '')
    .replace(/^>.+$/gm, '')
    .replace(/^!\[.+$/gm, '')
    .replace(/\*\*[^*]+：\*\*/g, '')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#') && l !== '---')
    .join(' ')

  return body.length > 280 ? `${body.slice(0, 277)}…` : body
}
