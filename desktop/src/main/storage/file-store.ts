import { app } from 'electron'
import { join, resolve } from 'path'
import { mkdir, access } from 'fs/promises'
import { constants } from 'fs'

export function getDataRoot(): string {
  // ~/OMySkills/ on all platforms
  return join(app.getPath('home'), 'OMySkills')
}

export function getRecordingsDir(): string {
  return join(getDataRoot(), 'recordings')
}

export function getSessionDir(sessionId: string): string {
  return join(getRecordingsDir(), sessionId)
}

export function getSessionAnalysisDir(sessionId: string): string {
  return join(getSessionDir(sessionId), 'analysis')
}

export function getSessionVideoPath(sessionId: string): string {
  return join(getSessionDir(sessionId), 'recording.webm')
}

export function getSessionAudioPath(sessionId: string): string {
  return join(getSessionDir(sessionId), 'audio.webm')
}

export function getSessionCombinedMediaPath(sessionId: string): string {
  return join(getSessionDir(sessionId), 'combined.webm')
}

export function getSessionEventLogPath(sessionId: string): string {
  return join(getSessionDir(sessionId), 'events.jsonl')
}

export function getSessionTranscriptPath(sessionId: string): string {
  return join(getSessionDir(sessionId), 'analysis', 'transcript.json')
}

export function getSessionKeyframesManifestPath(sessionId: string): string {
  return join(getSessionDir(sessionId), 'analysis', 'keyframes.json')
}

export function getSessionTimelinePath(sessionId: string): string {
  return join(getSessionDir(sessionId), 'analysis', 'timeline.md')
}

export function getSessionKeyframesDir(sessionId: string): string {
  return join(getSessionDir(sessionId), 'analysis', 'keyframes')
}

export function getSessionFunAsrDir(sessionId: string): string {
  return join(getSessionDir(sessionId), 'analysis', 'funasr')
}

export function getSessionStoryPath(sessionId: string): string {
  return join(getSessionDir(sessionId), 'analysis', 'story.md')
}

export function getSessionSkillGoalPath(sessionId: string): string {
  return join(getSessionDir(sessionId), 'analysis', 'skill-goal.txt')
}

export function getSessionSkillPackageDir(sessionId: string): string {
  return join(getSessionDir(sessionId), 'analysis', 'skills')
}

export function getSessionSkillPath(sessionId: string): string {
  return join(getSessionDir(sessionId), 'analysis', 'skill.md')
}

export function getSessionSkillJsonPath(sessionId: string): string {
  return join(getSessionDir(sessionId), 'analysis', 'skill.json')
}

export function resolveSessionAssetPath(sessionId: string, relativePath: string): string {
  const sessionDir = getSessionDir(sessionId)
  const normalizedPath = relativePath.replace(/^\/+/, '')
  const resolvedPath = resolve(sessionDir, normalizedPath)
  const allowedRoot = `${resolve(sessionDir)}/`

  if (!resolvedPath.startsWith(allowedRoot) && resolvedPath !== resolve(sessionDir)) {
    throw new Error('Invalid session asset path')
  }

  return resolvedPath
}

export async function ensureDataDirectories(): Promise<void> {
  for (const dir of [getDataRoot(), getRecordingsDir()]) {
    try {
      await access(dir, constants.F_OK)
    } catch {
      await mkdir(dir, { recursive: true })
    }
  }
}

export async function createSessionDirectories(sessionId: string): Promise<void> {
  for (const dir of [
    getSessionDir(sessionId),
    getSessionAnalysisDir(sessionId),
    getSessionKeyframesDir(sessionId),
    getSessionFunAsrDir(sessionId)
  ]) {
    await mkdir(dir, { recursive: true })
  }
}

export function generateSessionId(title?: string): string {
  const now = new Date()
  const datePart = now.toISOString().slice(0, 16).replace('T', '_').replace(':', '-')
  const slug = title
    ? title
        .toLowerCase()
        .replace(/[\u4e00-\u9fff]/g, '')   // strip CJK inline (handled separately by title logic)
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 40) || 'recording'
    : 'recording'
  return `${datePart}_${slug}`
}
