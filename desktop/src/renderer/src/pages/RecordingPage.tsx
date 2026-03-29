import { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { IPC } from '@shared/ipc-channels'
import { useRecorder } from '../hooks/useRecorder'
import type { AnalysisProgress } from '@shared/types'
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

export default function RecordingPage(): JSX.Element {
  const navigate = useNavigate()
  const { phase, elapsedMs, startRecording, stopRecording, error } = useRecorder()
  const [pageState, setPageState] = useState<PageState>('idle')
  const [sources, setSources] = useState<ScreenSource[]>([])
  const [title, setTitle] = useState('')
  const [analysisProgress, setAnalysisProgress] = useState<AnalysisProgress | null>(null)
  const [currentSessionId, setCurrentSessionId] = useState<string | null>(null)
  const [showSettings, setShowSettings] = useState(false)
  const [llmApiKey, setLlmApiKey] = useState(() => localStorage.getItem(LS_LLM_KEY) ?? '')
  const [whisperApiKey, setWhisperApiKey] = useState(() => localStorage.getItem(LS_WHISPER_KEY) ?? '')

  function saveLlmKey(v: string): void { setLlmApiKey(v); localStorage.setItem(LS_LLM_KEY, v) }
  function saveWhisperKey(v: string): void { setWhisperApiKey(v); localStorage.setItem(LS_WHISPER_KEY, v) }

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

  async function handleStartClick(): Promise<void> {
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
    await window.api.invoke(IPC.START_ANALYSIS, {
      sessionId: result.sessionId,
      llmApiKey: apiKey,
      whisperApiKey: whisperApiKey || apiKey
    })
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
      <div className="recording-page recording-active">
        <div className="recording-indicator">
          <span className="rec-dot" />
          <span className="rec-label">录制中</span>
        </div>
        <div className="elapsed-time">{elapsed}</div>
        <button className="btn-stop" onClick={handleStopRecording}>停止录制</button>
        {phase === 'stopping' && <p className="hint">正在保存录制文件...</p>}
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
        <p className="hint">分析完成后将自动跳转到时间线页面</p>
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
      {error && <p className="error-msg">{error}</p>}
      {!llmApiKey && (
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
