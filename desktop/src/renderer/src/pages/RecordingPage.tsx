import { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { IPC } from '@shared/ipc-channels'
import { useRecorder } from '../hooks/useRecorder'
import type { AnalysisProgress, StartAnalysisPayload } from '@shared/types'
import './RecordingPage.css'

interface ScreenSource {
  id: string
  name: string
  thumbnailDataUrl: string
  isScreen: boolean
}

interface DevCredentials {
  dashscopeApiKey?: string
  dashscopeBaseUrl?: string
  deepseekApiKey?: string
  deepseekBaseUrl?: string
  textModel?: string
  visionModel?: string
}

type PageState = 'idle' | 'source-select' | 'recording' | 'processing'

const LS_LLM_KEY = 'omyskills_llm_api_key'
const LS_WHISPER_KEY = 'omyskills_whisper_api_key'
const LS_DASHSCOPE_KEY = 'omyskills_dashscope_api_key'
const LS_OSS_ACCESS_KEY = 'omyskills_oss_access_key'
const LS_OSS_SECRET_KEY = 'omyskills_oss_secret_key'
const LS_OSS_BUCKET = 'omyskills_oss_bucket'
const LS_OSS_REGION = 'omyskills_oss_region'
const LS_INTENT_LLM_API_KEY = 'omyskills_intent_llm_api_key'
const LS_INTENT_LLM_BASE_URL = 'omyskills_intent_llm_base_url'
const LS_DEEPSEEK_API_KEY = 'omyskills_deepseek_api_key'
const LS_DEEPSEEK_BASE_URL = 'omyskills_deepseek_base_url'
const LS_TEXT_MODEL = 'omyskills_text_model'
const LS_VISION_MODEL = 'omyskills_vision_model'
const LS_VISION_BASE_URL = 'omyskills_vision_base_url'
const DEFAULT_DEEPSEEK_BASE_URL = 'https://api.deepseek.com'
const DEFAULT_VISION_BASE_URL = 'https://dashscope.aliyuncs.com/compatible-mode/v1'
const DEFAULT_TEXT_MODEL = 'qwen3.6-flash'
const DEFAULT_VISION_MODEL = 'qwen3-vl-flash'

export default function RecordingPage(): JSX.Element {
  const navigate = useNavigate()
  const { phase, elapsedMs, startRecording, stopRecording, error } = useRecorder()
  const [pageState, setPageState] = useState<PageState>('idle')
  const [sources, setSources] = useState<ScreenSource[]>([])
  const [skillGoal, setSkillGoal] = useState('')
  const [audioOnly, setAudioOnly] = useState(true)
  const [screenshotFlash, setScreenshotFlash] = useState(false)
  const [analysisProgress, setAnalysisProgress] = useState<AnalysisProgress | null>(null)
  const [currentSessionId, setCurrentSessionId] = useState<string | null>(null)
  const [showSettings, setShowSettings] = useState(false)
  const [llmApiKey, setLlmApiKey] = useState(() => localStorage.getItem(LS_LLM_KEY) ?? '')
  const [whisperApiKey, setWhisperApiKey] = useState(() => localStorage.getItem(LS_WHISPER_KEY) ?? '')
  const [dashscopeKey, setDashscopeKey] = useState(() => localStorage.getItem(LS_DASHSCOPE_KEY) ?? '')
  const [ossAccessKey, setOssAccessKey] = useState(() => localStorage.getItem(LS_OSS_ACCESS_KEY) ?? '')
  const [ossSecretKey, setOssSecretKey] = useState(() => localStorage.getItem(LS_OSS_SECRET_KEY) ?? '')
  const [ossBucket, setOssBucket] = useState(() => localStorage.getItem(LS_OSS_BUCKET) ?? '')
  const [ossRegion, setOssRegion] = useState(() => localStorage.getItem(LS_OSS_REGION) ?? '')
  const [intentLlmApiKey] = useState(() => localStorage.getItem(LS_INTENT_LLM_API_KEY) ?? '')
  const [intentLlmBaseUrl] = useState(() => localStorage.getItem(LS_INTENT_LLM_BASE_URL) ?? '')
  const [deepseekApiKey, setDeepseekApiKey] = useState(() => localStorage.getItem(LS_DEEPSEEK_API_KEY) ?? '')
  const [deepseekBaseUrl, setDeepseekBaseUrl] = useState(
    () => localStorage.getItem(LS_DEEPSEEK_BASE_URL) ?? DEFAULT_DEEPSEEK_BASE_URL
  )
  const [textModel, setTextModel] = useState(
    () => localStorage.getItem(LS_TEXT_MODEL) ?? DEFAULT_TEXT_MODEL
  )
  const [visionModel, setVisionModel] = useState(
    () => localStorage.getItem(LS_VISION_MODEL) ?? DEFAULT_VISION_MODEL
  )
  const [visionBaseUrl, setVisionBaseUrl] = useState(
    () => localStorage.getItem(LS_VISION_BASE_URL) ?? DEFAULT_VISION_BASE_URL
  )

  const hasTextLlm = Boolean(llmApiKey || deepseekApiKey || (dashscopeKey && textModel))
  const canStart = skillGoal.trim().length > 0

  function saveLlmKey(v: string): void { setLlmApiKey(v); localStorage.setItem(LS_LLM_KEY, v) }
  function saveWhisperKey(v: string): void { setWhisperApiKey(v); localStorage.setItem(LS_WHISPER_KEY, v) }
  function saveDashscopeKey(v: string): void { setDashscopeKey(v); localStorage.setItem(LS_DASHSCOPE_KEY, v) }
  function saveOssAccessKey(v: string): void { setOssAccessKey(v); localStorage.setItem(LS_OSS_ACCESS_KEY, v) }
  function saveOssSecretKey(v: string): void { setOssSecretKey(v); localStorage.setItem(LS_OSS_SECRET_KEY, v) }
  function saveOssBucket(v: string): void { setOssBucket(v); localStorage.setItem(LS_OSS_BUCKET, v) }
  function saveOssRegion(v: string): void { setOssRegion(v); localStorage.setItem(LS_OSS_REGION, v) }
  function saveDeepseekApiKey(v: string): void { setDeepseekApiKey(v); localStorage.setItem(LS_DEEPSEEK_API_KEY, v) }
  function saveDeepseekBaseUrl(v: string): void { setDeepseekBaseUrl(v); localStorage.setItem(LS_DEEPSEEK_BASE_URL, v) }
  function saveTextModel(v: string): void { setTextModel(v); localStorage.setItem(LS_TEXT_MODEL, v) }
  function saveVisionModel(v: string): void { setVisionModel(v); localStorage.setItem(LS_VISION_MODEL, v) }
  function saveVisionBaseUrl(v: string): void { setVisionBaseUrl(v); localStorage.setItem(LS_VISION_BASE_URL, v) }

  useEffect(() => {
    void window.api.invoke(IPC.GET_DEV_CREDENTIALS).then((raw) => {
      const creds = raw as DevCredentials | null
      if (!creds) return
      if (creds.dashscopeApiKey && !localStorage.getItem(LS_DASHSCOPE_KEY)) {
        saveDashscopeKey(creds.dashscopeApiKey)
      }
      if (creds.dashscopeBaseUrl && !localStorage.getItem(LS_VISION_BASE_URL)) {
        saveVisionBaseUrl(creds.dashscopeBaseUrl)
      }
      if (creds.deepseekApiKey && !localStorage.getItem(LS_DEEPSEEK_API_KEY)) {
        saveDeepseekApiKey(creds.deepseekApiKey)
      }
      if (creds.deepseekBaseUrl && !localStorage.getItem(LS_DEEPSEEK_BASE_URL)) {
        saveDeepseekBaseUrl(creds.deepseekBaseUrl)
      }
      if (creds.textModel && !localStorage.getItem(LS_TEXT_MODEL)) {
        saveTextModel(creds.textModel)
      }
      if (creds.visionModel && !localStorage.getItem(LS_VISION_MODEL)) {
        saveVisionModel(creds.visionModel)
      }
    })
  }, [])

  useEffect(() => {
    const unsubscribe = window.api.on(IPC.ANALYSIS_PROGRESS, (progress) => {
      const p = progress as AnalysisProgress
      setAnalysisProgress(p)
      if (p.stage === 'complete' && currentSessionId) {
        navigate(`/timeline/${currentSessionId}`)
      }
    })
    return unsubscribe
  }, [currentSessionId, navigate])

  useEffect(() => {
    const unsubscribe = window.api.on(IPC.SCREENSHOT_TAKEN, () => {
      setScreenshotFlash(true)
      setTimeout(() => setScreenshotFlash(false), 600)
    })
    return unsubscribe
  }, [])

  async function handleStartClick(): Promise<void> {
    if (!canStart) return
    const goal = skillGoal.trim()
    if (audioOnly) {
      setPageState('recording')
      await startRecording({ skillGoal: goal, captureAudio: true, audioOnly: true })
      return
    }
    const srcs = await window.api.invoke(IPC.GET_SOURCES) as ScreenSource[]
    setSources(srcs)
    setPageState('source-select')
  }

  async function handleSourceSelect(source: ScreenSource): Promise<void> {
    setPageState('recording')
    await startRecording({
      skillGoal: skillGoal.trim(),
      sourceId: source.id,
      captureAudio: true
    })
  }

  async function handleStopRecording(): Promise<void> {
    const result = await stopRecording()
    setCurrentSessionId(result.sessionId)
    setPageState('processing')
    setAnalysisProgress({ sessionId: result.sessionId, stage: 'extracting-frames', message: '准备分析...' })

    const payload: StartAnalysisPayload = {
      sessionId: result.sessionId,
      llmApiKey: llmApiKey,
      whisperApiKey: whisperApiKey || llmApiKey,
      funasrApiKey: dashscopeKey || undefined,
      ossAccessKey: ossAccessKey || undefined,
      ossSecretKey: ossSecretKey || undefined,
      ossBucket: ossBucket || undefined,
      ossRegion: ossRegion || undefined,
      intentLlmApiKey: intentLlmApiKey || undefined,
      intentLlmBaseUrl: intentLlmBaseUrl || undefined,
      deepseekApiKey: deepseekApiKey || undefined,
      deepseekBaseUrl: deepseekBaseUrl || undefined,
      textModel: textModel || undefined,
      visionModel: visionModel || undefined,
      visionBaseUrl: visionBaseUrl || undefined
    }

    await window.api.invoke(IPC.START_ANALYSIS, payload)
  }

  if (pageState === 'source-select') {
    return (
      <div className="recording-page">
        <div className="page-header">
          <div className="page-header-text">
            <h2 className="page-title">选择录制范围</h2>
            <p className="page-subtitle">技能目标：{skillGoal}</p>
          </div>
        </div>
        <div className="source-grid">
          {sources.map((s) => (
            <button key={s.id} className="source-card" onClick={() => handleSourceSelect(s)}>
              <img src={s.thumbnailDataUrl} alt={s.name} />
              <span>{s.name}</span>
            </button>
          ))}
        </div>
        <button className="btn-secondary" onClick={() => setPageState('idle')}>取消</button>
      </div>
    )
  }

  if (pageState === 'recording') {
    const elapsed = formatElapsed(elapsedMs)
    return (
      <div className={`recording-page recording-active${screenshotFlash ? ' screenshot-flash' : ''}`}>
        <div className="recording-stage">
          <div className="recording-indicator">
            <span className="rec-dot" />
            <span className="rec-label">录制中</span>
          </div>
          <p className="recording-goal">{skillGoal}</p>
          <div className="elapsed-time">{elapsed}</div>
          <button className="btn-stop" onClick={handleStopRecording}>停止录制</button>
          {phase === 'stopping' && <p className="hint">正在保存录制文件...</p>}
          <p className="hint">
            按 <kbd>{navigator.platform.includes('Mac') ? '⌘⇧S' : 'Ctrl+Shift+S'}</kbd> 快速截屏
          </p>
        </div>
        {screenshotFlash && <div className="screenshot-toast">截图已保存 ✓</div>}
      </div>
    )
  }

  if (pageState === 'processing') {
    return (
      <div className="recording-page processing">
        <div className="processing-card">
          <div className="processing-spinner" />
          <h2 className="page-title" style={{ fontSize: '22px', marginBottom: '8px' }}>正在分析录制</h2>
          <div className="progress-stage">{analysisProgress?.message ?? '准备中...'}</div>
          {analysisProgress?.stageProgress !== undefined && (
            <div className="progress-bar">
              <div className="progress-fill" style={{ width: `${analysisProgress.stageProgress}%` }} />
            </div>
          )}
          <p className="hint" style={{ marginTop: '16px' }}>
            {hasTextLlm
              ? '将依次生成原始 timeline → story.md，之后可在文档页创作 Skill'
              : '将生成原始 timeline；未配置 AI 时跳过 story.md'}
          </p>
        </div>
      </div>
    )
  }

  return (
    <div className="recording-page">
      <div className="page-header">
        <div className="page-header-text">
          <h2 className="page-title">新建技能录制</h2>
          <p className="page-subtitle">先说明要打造什么技能，再录一遍操作并讲解——系统将按 timeline → story → Skill 的顺序帮你沉淀。</p>
        </div>
        <button className="btn-icon" title="API 设置" onClick={() => setShowSettings(v => !v)} aria-label="设置">
          ⚙
        </button>
      </div>

      {showSettings && (
        <div className="settings-panel">
          <div className="settings-group">
            <h3>基础模型</h3>
            <div className="form-row">
              <label>Anthropic API Key（Claude）</label>
              <input type="password" placeholder="sk-ant-..." value={llmApiKey} onChange={(e) => saveLlmKey(e.target.value)} />
            </div>
            <div className="form-row">
              <label>OpenAI API Key（Whisper，留空则同上）</label>
              <input type="password" placeholder="sk-..." value={whisperApiKey} onChange={(e) => saveWhisperKey(e.target.value)} />
            </div>
          </div>

          <div className="settings-group">
            <h3>阿里云 DashScope</h3>
            <p className="settings-help">配置 DashScope Key 后可用于 FunASR、视觉识图与文本生成（compatible-mode）。</p>
            <div className="form-row">
              <label>DashScope API Key</label>
              <input type="password" placeholder="sk-..." value={dashscopeKey} onChange={(e) => saveDashscopeKey(e.target.value)} />
            </div>
            <div className="form-row">
              <label>Compatible-mode Base URL</label>
              <input type="text" placeholder={DEFAULT_VISION_BASE_URL} value={visionBaseUrl} onChange={(e) => saveVisionBaseUrl(e.target.value)} />
            </div>
            <div className="form-row">
              <label>文本模型（story / skill）</label>
              <input type="text" placeholder={DEFAULT_TEXT_MODEL} value={textModel} onChange={(e) => saveTextModel(e.target.value)} />
            </div>
            <div className="form-row">
              <label>视觉模型（关键帧识图）</label>
              <input type="text" placeholder={DEFAULT_VISION_MODEL} value={visionModel} onChange={(e) => saveVisionModel(e.target.value)} />
            </div>
          </div>

          <div className="settings-group">
            <h3>FunASR（可选 OSS）</h3>
            <div className="form-row">
              <label>OSS Access Key</label>
              <input type="password" placeholder="LTAI..." value={ossAccessKey} onChange={(e) => saveOssAccessKey(e.target.value)} />
            </div>
            <div className="form-row">
              <label>OSS Secret Key</label>
              <input type="password" value={ossSecretKey} onChange={(e) => saveOssSecretKey(e.target.value)} />
            </div>
            <div className="form-row">
              <label>OSS Bucket</label>
              <input type="text" value={ossBucket} onChange={(e) => saveOssBucket(e.target.value)} />
            </div>
            <div className="form-row">
              <label>OSS Region</label>
              <input type="text" placeholder="oss-cn-hangzhou" value={ossRegion} onChange={(e) => saveOssRegion(e.target.value)} />
            </div>
          </div>

          <div className="settings-group">
            <h3>DeepSeek（可选）</h3>
            <div className="form-row">
              <label>DeepSeek API Key</label>
              <input type="password" value={deepseekApiKey} onChange={(e) => saveDeepseekApiKey(e.target.value)} />
            </div>
            <div className="form-row">
              <label>DeepSeek Base URL</label>
              <input type="text" placeholder={DEFAULT_DEEPSEEK_BASE_URL} value={deepseekBaseUrl} onChange={(e) => saveDeepseekBaseUrl(e.target.value)} />
            </div>
          </div>
        </div>
      )}

      <div className="hero-card">
        <div className="form-row" style={{ marginBottom: '16px' }}>
          <label>技能目标 <span className="required-mark">*</span></label>
          <textarea
            className="skill-goal-input"
            placeholder="例：教新人如何从舟山政府数据平台下载月度报表并整理到 Excel"
            value={skillGoal}
            onChange={(e) => setSkillGoal(e.target.value)}
            rows={3}
          />
          <p className="field-hint">描述你希望沉淀成「记忆技能」的业务场景与目标，填写后才能开始录制。</p>
        </div>

        <label className="toggle-card" htmlFor="audio-only-toggle">
          <input id="audio-only-toggle" type="checkbox" checked={audioOnly} onChange={(e) => setAudioOnly(e.target.checked)} />
          <div className="toggle-card-body">
            <div className="toggle-card-title">仅录音（不录屏）</div>
            <div className="toggle-card-desc">
              适合口述流程 + 手动截图。录制时按{' '}
              <kbd>{navigator.platform.includes('Mac') ? '⌘⇧S' : 'Ctrl+Shift+S'}</kbd>{' '}
              随时截屏。
            </div>
          </div>
        </label>
      </div>

      {error && <p className="error-msg">{error}</p>}
      {!hasTextLlm && (
        <p className="warn-msg">未配置 AI Key：录制后仅生成原始 timeline，不会生成 story.md。可在 ⚙ 中配置 DashScope 或 DeepSeek。</p>
      )}

      <div className="cta-row">
        <button className="btn-primary" onClick={handleStartClick} disabled={!canStart}>
          开始录制
        </button>
        <p className="hint" style={{ margin: 0 }}>边操作边讲解，完成后自动生成 timeline{hasTextLlm ? ' 与 story' : ''}。</p>
      </div>
    </div>
  )
}

function formatElapsed(ms: number): string {
  const totalSec = Math.floor(ms / 1000)
  const m = Math.floor(totalSec / 60)
  const s = totalSec % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}
