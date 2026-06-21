import type { LlmConfig } from './llm-client'
import { createAnthropicLlmConfig, createOpenAiCompatibleLlmConfig } from './llm-client'
import type { IntentExtractionConfig } from './intent-extractor'
import type { LlmProviderType } from './llm-provider'

export interface ResolvedLlmSettings {
  textConfig: LlmConfig | null
  visionConfig: LlmConfig | null
  intentConfig: IntentExtractionConfig
  hasTextLlm: boolean
  hasVisionLlm: boolean
}

export interface AnalysisLlmInput {
  llmApiKey: string
  llmBaseUrl?: string
  funasrApiKey?: string
  intentLlmApiKey?: string
  intentLlmBaseUrl?: string
  deepseekApiKey?: string
  deepseekBaseUrl?: string
  textModel?: string
  visionModel?: string
  visionBaseUrl?: string
}

const DEFAULT_DEEPSEEK_BASE_URL = 'https://api.deepseek.com'
const DEFAULT_VISION_BASE_URL = 'https://dashscope.aliyuncs.com/compatible-mode/v1'
const DEFAULT_TEXT_MODEL = 'deepseek-v4-flash'

export function resolveLlmSettings(config: AnalysisLlmInput): ResolvedLlmSettings {
  const textConfig = resolveTextConfig(config)
  const visionConfig = resolveVisionConfig(config)
  const intentConfig = resolveIntentConfig(config)

  return {
    textConfig,
    visionConfig,
    intentConfig,
    hasTextLlm: textConfig !== null,
    hasVisionLlm: visionConfig !== null
  }
}

function resolveTextConfig(config: AnalysisLlmInput): LlmConfig | null {
  if (config.deepseekApiKey) {
    return createOpenAiCompatibleLlmConfig({
      apiKey: config.deepseekApiKey,
      baseUrl: config.deepseekBaseUrl ?? DEFAULT_DEEPSEEK_BASE_URL,
      textModel: config.textModel ?? DEFAULT_TEXT_MODEL
    })
  }

  if (config.funasrApiKey && config.textModel) {
    return createOpenAiCompatibleLlmConfig({
      apiKey: config.funasrApiKey,
      baseUrl: config.visionBaseUrl ?? DEFAULT_VISION_BASE_URL,
      textModel: config.textModel
    })
  }

  if (config.llmApiKey) {
    return createAnthropicLlmConfig({
      apiKey: config.llmApiKey,
      baseUrl: config.llmBaseUrl
    })
  }

  return null
}

function resolveVisionConfig(config: AnalysisLlmInput): LlmConfig | null {
  if (config.funasrApiKey && config.visionModel) {
    return createOpenAiCompatibleLlmConfig({
      apiKey: config.funasrApiKey,
      baseUrl: config.visionBaseUrl ?? DEFAULT_VISION_BASE_URL,
      visionModel: config.visionModel
    })
  }

  if (config.llmApiKey) {
    return createAnthropicLlmConfig({
      apiKey: config.llmApiKey,
      baseUrl: config.llmBaseUrl
    })
  }

  return null
}

function resolveIntentConfig(config: AnalysisLlmInput): IntentExtractionConfig {
  if (config.deepseekApiKey) {
    return {
      intentLlmApiKey: config.deepseekApiKey,
      intentLlmBaseUrl: config.deepseekBaseUrl ?? DEFAULT_DEEPSEEK_BASE_URL,
      intentLlmProvider: 'openai-compatible',
      intentLlmModel: config.textModel ?? DEFAULT_TEXT_MODEL
    }
  }

  if (config.funasrApiKey && config.textModel) {
    return {
      intentLlmApiKey: config.funasrApiKey,
      intentLlmBaseUrl: config.visionBaseUrl ?? DEFAULT_VISION_BASE_URL,
      intentLlmProvider: 'openai-compatible',
      intentLlmModel: config.textModel
    }
  }

  if (config.intentLlmApiKey && config.intentLlmBaseUrl) {
    return {
      intentLlmApiKey: config.intentLlmApiKey,
      intentLlmBaseUrl: config.intentLlmBaseUrl,
      intentLlmProvider: inferProviderFromBaseUrl(config.intentLlmBaseUrl)
    }
  }

  return {}
}

function inferProviderFromBaseUrl(baseUrl: string): LlmProviderType {
  const normalized = baseUrl.toLowerCase()
  if (normalized.includes('anthropic.com')) {
    return 'anthropic'
  }
  return 'openai-compatible'
}
