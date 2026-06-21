import { existsSync } from 'fs'
import { readFile } from 'fs/promises'
import { join } from 'path'
import { app } from 'electron'

export interface DevCredentials {
  dashscopeApiKey?: string
  dashscopeBaseUrl?: string
  deepseekApiKey?: string
  deepseekBaseUrl?: string
  textModel?: string
  visionModel?: string
  ossAccessKey?: string
  ossSecretKey?: string
  ossBucket?: string
  ossRegion?: string
}

function getCredentialsPath(): string {
  return join(app.getAppPath(), 'dev-credentials.local.json')
}

export async function loadDevCredentials(): Promise<DevCredentials | null> {
  const path = getCredentialsPath()
  if (!existsSync(path)) return null
  try {
    const raw = await readFile(path, 'utf-8')
    return JSON.parse(raw) as DevCredentials
  } catch {
    return null
  }
}
