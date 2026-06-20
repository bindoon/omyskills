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
const DEFAULT_TEXT_MODEL = 'deepseek-v4-flash'
const DEFAULT_VISION_MODEL = 'qwen3-vl-flash'

export default function RecordingPage(): JSX.Element {
  const navigate = useNavigate()
  const { phase, elapsedMs, startRecording, stopRecording, error } = useRecorder()
  const [pageState, setPageState] = useState<PageState>('idle')
  const [sources, setSources] = useState<ScreenSource[]>([])
  const [title, setTitle] = useState('')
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
  const [intentLlmApiKey, setIntentLlmApiKey] = useState(() => localStorage.getItem(LS_INTENT_LLM_API_KEY) ?? '')
  const [intentLlmBaseUrl, setIntentLlmBaseUrl] = useState(() => localStorage.getItem(LS_INTENT_LLM_BASE_URL) ?? '')
  const [deepseekApiKey, setDeepseekApiKey] = useState(() => localStorage.getItem(LS_DEEPSEEK_API_KEY) ?? '')
  const [deepseekBaseUrl, setDeepseekBaseUrl] = useState(
    () => localStorage.getItem(LS_DEEPSEEK_BASE_URL) ?? DEFAULT_DEEPSEEK_BASE_URL
  )
  const [textModel, setTextModel] = useState(() => localStorage.getItem(LS_TEXT_MODEL) ?? '')
  const [visionModel, setVisionModel] = useState(() => localStorage.getItem(LS_VISION_MODEL) ?? '')
  const [visionBaseUrl, setVisionBaseUrl] = useState(
    () => localStorage.getItem(LS_VISION_BASE_URL) ?? DEFAULT_VISION_BASE_URL
  )

  function saveLlmKey(v: string): void { setLlmApiKey(v); localStorage.setItem(LS_LLM_KEY, v) }
  function saveWhisperKey(v: string): void { setWhisperApiKey(v); localStorage.setItem(LS_WHISPER_KEY, v) }
  function saveDashscopeKey(v: string): void { setDashscopeKey(v); localStorage.setItem(LS_DASHSCOPE_KEY, v) }
  function saveOssAccessKey(v: string): void { setOssAccessKey(v); localStorage.setItem(LS_OSS_ACCESS_KEY, v) }
  function saveOssSecretKey(v: string): void { setOssSecretKey(v); localStorage.setItem(LS_OSS_SECRET_KEY, v) }
  function saveOssBucket(v: string): void { setOssBucket(v); localStorage.setItem(LS_OSS_BUCKET, v) }
  function saveOssRegion(v: string): void { setOssRegion(v); localStorage.setItem(LS_OSS_REGION, v) }
  function saveIntentLlmApiKey(v: string): void { setIntentLlmApiKey(v); localStorage.setItem(LS_INTENT_LLM_API_KEY, v) }
  function saveIntentLlmBaseUrl(v: string): void { setIntentLlmBaseUrl(v); localStorage.setItem(LS_INTENT_LLM_BASE_URL, v) }
  function saveDeepseekApiKey(v: string): void { setDeepseekApiKey(v); localStorage.setItem(LS_DEEPSEEK_API_KEY, v) }
  function saveDeepseekBaseUrl(v: string): void { setDeepseekBaseUrl(v); localStorage.setItem(LS_DEEPSEEK_BASE_URL, v) }
  function saveTextModel(v: string): void { setTextModel(v); localStorage.setItem(LS_TEXT_MODEL, v) }
  function saveVisionModel(v: string): void { setVisionModel(v); localStorage.setItem(LS_VISION_MODEL, v) }
  function saveVisionBaseUrl(v: string): void { setVisionBaseUrl(v); localStorage.setItem(LS_VISION_BASE_URL, v) }

  // Listen for analysis progress from main process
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

  // Listen for screenshot taken events (show brief flash feedback)
  useEffect(() => {
    const unsubscribe = window.api.on(IPC.SCREENSHOT_TAKEN, () => {
      setScreenshotFlash(true)
      setTimeout(() => setScreenshotFlash(false), 600)
    })
    return unsubscribe
  }, [])

  async function handleStartClick(): Promise<void> {
    if (audioOnly) {
      // Audio-only: skip source selection, start recording directly
      setPageState('recording')
      await startRecording({
        title: title || undefined,
        captureAudio: true,
        audioOnly: true
      })
      return
    }
    const srcs = await window.api.invoke(IPC.GET_SOURCES) as ScreenSource[]
    setSources(srcs)
    setPageState('source-select')
  }

  async function handleSourceSelect(source: ScreenSource): Promise<void> {
    setPageState('recording')
    await startRecording({
      title: title || undefined,
      sourceId: source.id,
      captureAudio: true
    })
  }

  async function handleStopRecording(): Promise<void> {
    const result = await stopRecording()
    setCurrentSessionId(result.sessionId)
    setPageState('processing')
    setAnalysisProgress({ sessionId: result.sessionId, stage: 'extracting-frames', message: '准备分析...' })

    const apiKey = llmApiKey
    const payload: StartAnalysisPayload = {
      sessionId: result.sessionId,
      llmApiKey: apiKey,
      whisperApiKey: whisperApiKey || apiKey,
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
        <h2>选择录制范围</h2>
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
        <div className="recording-indicator">
          <span className="rec-dot" />
          <span className="rec-label">录制中</span>
        </div>
        <div className="elapsed-time">{elapsed}</div>
        <button className="btn-stop" onClick={handleStopRecording}>停止录制</button>
        {phase === 'stopping' && <p className="hint">正在保存录制文件...</p>}
        <p className="hint">
          按 <kbd>{navigator.platform.includes('Mac') ? '⌘⇧S' : 'Ctrl+Shift+S'}</kbd> 快速截屏
        </p>
        {screenshotFlash && <div className="screenshot-toast">截图已保存 ✓</div>}
      </div>
    )
  }

  if (pageState === 'processing') {
    return (
      <div className="recording-page processing">
        <h2>正在分析录制内容</h2>
        <div className="progress-stage">{analysisProgress?.message ?? '准备中...'}</div>
        {analysisProgress?.stageProgress !== undefined && (
          <div className="progress-bar">
            <div className="progress-fill" style={{ width: `${analysisProgress.stageProgress}%` }} />
          </div>
        )}
        <p className="hint">分析完成后将自动跳转到流程文档页面</p>
      </div>
    )
  }

  // Idle state
  return (
    <div className="recording-page">
      <div className="page-header">
        <h2>新建录制</h2>
        <button className="btn-icon" title="API 设置" onClick={() => setShowSettings(v => !v)}>⚙</button>
      </div>

      {showSettings && (
        <div className="settings-panel">
          <div className="settings-group">
            <h3>基础模型</h3>
            <div className="form-row">
              <label>Anthropic API Key（Claude）</label>
              <input
                type="password"
                placeholder="sk-ant-..."
                value={llmApiKey}
                onChange={(e) => saveLlmKey(e.target.value)}
              />
            </div>
            <div className="form-row">
              <label>OpenAI API Key（Whisper，留空则同上）</label>
              <input
                type="password"
                placeholder="sk-..."
                value={whisperApiKey}
                onChange={(e) => saveWhisperKey(e.target.value)}
              />
            </div>
          </div>

          <div className="settings-group">
            <h3>阿里云 FunASR</h3>
            <p className="settings-help">配置 DashScope 与 OSS 后，分析会优先走音频驱动路径。</p>
            <div className="form-row">
              <label>DashScope API Key</label>
              <input
                type="password"
                placeholder="sk-..."
                value={dashscopeKey}
                onChange={(e) => saveDashscopeKey(e.target.value)}
              />
            </div>
            <div className="form-row">
              <label>OSS Access Key</label>
              <input
                type="password"
                placeholder="LTAI..."
                value={ossAccessKey}
                onChange={(e) => saveOssAccessKey(e.target.value)}
              />
            </div>
            <div className="form-row">
              <label>OSS Secret Key</label>
              <input
                type="password"
                placeholder="请输入 OSS Secret Key"
                value={ossSecretKey}
                onChange={(e) => saveOssSecretKey(e.target.value)}
              />
            </div>
            <div className="form-row">
              <label>OSS Bucket</label>
              <input
                type="text"
                placeholder="your-bucket-name"
                value={ossBucket}
                onChange={(e) => saveOssBucket(e.target.value)}
              />
            </div>
            <div className="form-row">
              <label>OSS Region</label>
              <input
                type="text"
                placeholder="oss-cn-hangzhou"
                value={ossRegion}
                onChange={(e) => saveOssRegion(e.target.value)}
              />
            </div>
          </div>

          <div className="settings-group">
            <h3>国内模型（DeepSeek / DashScope 视觉）</h3>
            <p className="settings-help">
              配置 DeepSeek 后，timeline / story / intent 将优先走 OpenAI-compatible 文本模型；配置视觉模型后，关键帧识图走 DashScope compatible-mode。
            </p>
            <div className="form-row">
              <label>DeepSeek API Key</label>
              <input
                type="password"
                placeholder="sk-..."
                value={deepseekApiKey}
                onChange={(e) => saveDeepseekApiKey(e.target.value)}
              />
            </div>
            <div className="form-row">
              <label>DeepSeek Base URL</label>
              <input
                type="text"
                placeholder={DEFAULT_DEEPSEEK_BASE_URL}
                value={deepseekBaseUrl}
                onChange={(e) => saveDeepseekBaseUrl(e.target.value)}
              />
            </div>
            <div className="form-row">
              <label>文本模型（timeline / story / intent）</label>
              <input
                type="text"
                placeholder={DEFAULT_TEXT_MODEL}
                value={textModel}
                onChange={(e) => saveTextModel(e.target.value)}
              />
            </div>
            <div className="form-row">
              <label>视觉模型（关键帧识图，复用上方 DashScope Key）</label>
              <input
                type="text"
                placeholder={DEFAULT_VISION_MODEL}
                value={visionModel}
                onChange={(e) => saveVisionModel(e.target.value)}
              />
            </div>
            <div className="form-row">
              <label>DashScope 视觉 Base URL</label>
              <input
                type="text"
                placeholder={DEFAULT_VISION_BASE_URL}
                value={visionBaseUrl}
                onChange={(e) => saveVisionBaseUrl(e.target.value)}
              />
            </div>
          </div>

          <div className="settings-group">
            <h3>意图分析模型</h3>
            <p className="settings-help">可选。留空时会直接把 transcript 段落映射为意图点。</p>
            <div className="form-row">
              <label>Intent LLM API Key</label>
              <input
                type="password"
                placeholder="sk-ant-..."
                value={intentLlmApiKey}
                onChange={(e) => saveIntentLlmApiKey(e.target.value)}
              />
            </div>
            <div className="form-row">
              <label>Intent LLM Base URL</label>
              <input
                type="text"
                placeholder="https://api.anthropic.com"
                value={intentLlmBaseUrl}
                onChange={(e) => saveIntentLlmBaseUrl(e.target.value)}
              />
            </div>
          </div>
        </div>
      )}

      <div className="form-row">
        <label>录制标题（可选）</label>
        <input
          type="text"
          placeholder="例：舟山政府数据下载"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
      </div>
      <div className="form-row form-row-toggle">
        <label>
          <input
            type="checkbox"
            checked={audioOnly}
            onChange={(e) => setAudioOnly(e.target.checked)}
          />
          &nbsp;仅录音（不录屏）
        </label>
        {audioOnly && (
          <p className="hint" style={{ margin: '4px 0 0' }}>
            录制时按 <kbd>{navigator.platform.includes('Mac') ? '⌘⇧S' : 'Ctrl+Shift+S'}</kbd> 可随时快速截屏
          </p>
        )}
      </div>
      {error && <p className="error-msg">{error}</p>}
      {!llmApiKey && !deepseekApiKey && (
        <p className="warn-msg">⚠ 未配置 API Key，录制后将跳过 AI 分析。点击右上角 ⚙ 配置。</p>
      )}
      <button className="btn-primary" onClick={handleStartClick}>开始录制</button>
      <p className="hint">录制开始后，请正常操作您的电脑。可边操作边口头讲解内容。</p>
    </div>
  )
}

function formatElapsed(ms: number): string {
  const totalSec = Math.floor(ms / 1000)
  const m = Math.floor(totalSec / 60)
  const s = totalSec % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}
