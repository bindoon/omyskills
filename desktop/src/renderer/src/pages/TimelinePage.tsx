import { useState, useEffect, useCallback } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { IPC } from '@shared/ipc-channels'
import type { Keyframe, RecordingSession, StorySummary, CreateSkillPayload } from '@shared/types'
import './TimelinePage.css'

interface SessionAsset {
  mimeType: string
  data: Uint8Array
}

type PlaybackKind = 'video' | 'audio' | null
type WorkflowStep = 1 | 2 | 3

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

const WORKFLOW_LABELS: Record<WorkflowStep, string> = {
  1: '原始记录',
  2: '流程理解',
  3: '创作 Skill'
}

function buildSkillPayload(sessionId: string): CreateSkillPayload {
  const llmApiKey = localStorage.getItem(LS_LLM_KEY) ?? ''
  return {
    sessionId,
    llmApiKey,
    whisperApiKey: localStorage.getItem(LS_WHISPER_KEY) ?? llmApiKey,
    funasrApiKey: localStorage.getItem(LS_DASHSCOPE_KEY) ?? undefined,
    ossAccessKey: localStorage.getItem(LS_OSS_ACCESS_KEY) ?? undefined,
    ossSecretKey: localStorage.getItem(LS_OSS_SECRET_KEY) ?? undefined,
    ossBucket: localStorage.getItem(LS_OSS_BUCKET) ?? undefined,
    ossRegion: localStorage.getItem(LS_OSS_REGION) ?? undefined,
    intentLlmApiKey: localStorage.getItem(LS_INTENT_LLM_API_KEY) ?? undefined,
    intentLlmBaseUrl: localStorage.getItem(LS_INTENT_LLM_BASE_URL) ?? undefined,
    deepseekApiKey: localStorage.getItem(LS_DEEPSEEK_API_KEY) ?? undefined,
    deepseekBaseUrl: localStorage.getItem(LS_DEEPSEEK_BASE_URL) ?? undefined,
    textModel: localStorage.getItem(LS_TEXT_MODEL) ?? undefined,
    visionModel: localStorage.getItem(LS_VISION_MODEL) ?? undefined,
    visionBaseUrl: localStorage.getItem(LS_VISION_BASE_URL) ?? undefined
  }
}

export default function TimelinePage(): JSX.Element {
  const { sessionId } = useParams<{ sessionId: string }>()
  const navigate = useNavigate()
  const [workflowStep, setWorkflowStep] = useState<WorkflowStep>(1)
  const [storyMarkdown, setStoryMarkdown] = useState<string | null>(null)
  const [timelineMarkdown, setTimelineMarkdown] = useState<string | null>(null)
  const [skillMarkdown, setSkillMarkdown] = useState<string | null>(null)
  const [storySummary, setStorySummary] = useState<StorySummary | null>(null)
  const [keyframes, setKeyframes] = useState<Keyframe[]>([])
  const [loading, setLoading] = useState(true)
  const [session, setSession] = useState<RecordingSession | null>(null)
  const [playbackUrl, setPlaybackUrl] = useState<string | null>(null)
  const [playbackKind, setPlaybackKind] = useState<PlaybackKind>(null)
  const [playbackLabel, setPlaybackLabel] = useState('录制回放')
  const [audioUrl, setAudioUrl] = useState<string | null>(null)
  const [keyframeUrls, setKeyframeUrls] = useState<Record<string, string>>({})
  const [creatingSkill, setCreatingSkill] = useState(false)
  const [skillError, setSkillError] = useState<string | null>(null)
  const [skillProgress, setSkillProgress] = useState<string | null>(null)

  const reloadDocuments = useCallback(async (): Promise<void> => {
    if (!sessionId) return
    const [storyMd, timelineMd, skillMd, summary, kfs, sessionRecord] = await Promise.all([
      window.api.invoke(IPC.GET_STORY, sessionId) as Promise<string | null>,
      window.api.invoke(IPC.GET_TIMELINE, sessionId) as Promise<string | null>,
      window.api.invoke(IPC.GET_SKILL, sessionId) as Promise<string | null>,
      window.api.invoke(IPC.GET_STORY_SUMMARY, sessionId) as Promise<StorySummary | null>,
      window.api.invoke(IPC.GET_KEYFRAMES, sessionId) as Promise<Keyframe[]>,
      window.api.invoke(IPC.GET_SESSION, sessionId) as Promise<RecordingSession | null>
    ])
    setStoryMarkdown(storyMd)
    setTimelineMarkdown(timelineMd)
    setSkillMarkdown(skillMd)
    setStorySummary(summary)
    setKeyframes(kfs ?? [])
    setSession(sessionRecord)
    if (skillMd) setWorkflowStep(3)
  }, [sessionId])

  useEffect(() => {
    if (!sessionId) return
    reloadDocuments().finally(() => setLoading(false))
  }, [sessionId, reloadDocuments])

  useEffect(() => {
    if (!sessionId) return
    const activeSessionId = sessionId
    let cancelled = false
    const objectUrls: string[] = []

    async function loadAssets(): Promise<void> {
      const [combinedAsset, videoAsset, audioAsset, keyframeAssets] = await Promise.all([
        loadSessionAsset(activeSessionId, 'combined.webm'),
        loadSessionAsset(activeSessionId, 'recording.webm'),
        loadSessionAsset(activeSessionId, 'audio.webm'),
        Promise.all(
          keyframes.map(async (kf) => ({
            filename: kf.filename,
            asset: await loadSessionAsset(activeSessionId, `analysis/keyframes/${kf.filename}`)
          }))
        )
      ])

      if (cancelled) {
        objectUrls.forEach((url) => URL.revokeObjectURL(url))
        return
      }

      if (combinedAsset?.url) objectUrls.push(combinedAsset.url)
      if (videoAsset?.url) objectUrls.push(videoAsset.url)
      if (audioAsset?.url) objectUrls.push(audioAsset.url)
      keyframeAssets.forEach((item) => { if (item.asset?.url) objectUrls.push(item.asset.url) })

      const resolvedPlaybackAsset = combinedAsset ?? videoAsset ?? audioAsset
      setPlaybackUrl(resolvedPlaybackAsset?.url ?? null)
      setPlaybackKind((combinedAsset || videoAsset) ? 'video' : audioAsset ? 'audio' : null)
      setPlaybackLabel(combinedAsset ? '录制回放' : videoAsset ? '录屏视频' : audioAsset ? '录音回放' : '录制回放')
      setAudioUrl(!combinedAsset && videoAsset ? (audioAsset?.url ?? null) : null)
      setKeyframeUrls(Object.fromEntries(
        keyframeAssets.filter((item) => item.asset?.url).map((item) => [item.filename, item.asset!.url])
      ))
    }

    void loadAssets()
    return () => {
      cancelled = true
      objectUrls.forEach((url) => URL.revokeObjectURL(url))
    }
  }, [sessionId, keyframes])

  useEffect(() => {
    const unsubscribe = window.api.on(IPC.ANALYSIS_PROGRESS, (progress) => {
      const p = progress as { stage?: string; message?: string; sessionId?: string }
      if (p.sessionId === sessionId && p.stage === 'generating-skill') {
        setSkillProgress(p.message ?? null)
      }
    })
    return unsubscribe
  }, [sessionId])

  async function handleCreateSkill(): Promise<void> {
    if (!sessionId || !storyMarkdown) return
    setCreatingSkill(true)
    setSkillError(null)
    setSkillProgress('正在启动 skill-creator...')
    setWorkflowStep(3)
    try {
      await window.api.invoke(IPC.CREATE_SKILL, buildSkillPayload(sessionId))
      await reloadDocuments()
    } catch (err) {
      setSkillError(err instanceof Error ? err.message : String(err))
    } finally {
      setCreatingSkill(false)
      setSkillProgress(null)
    }
  }

  async function handleOpenSkillJson(): Promise<void> {
    if (!sessionId) return
    await window.api.invoke(IPC.OPEN_SKILL_JSON, sessionId)
  }

  const markdownComponents: Components = {
    img: ({ src, alt }) => {
      const resolvedSrc = resolveStoryImageSrc(src, keyframeUrls)
      if (!resolvedSrc) {
        return <div className="story-image-missing">图片未加载：{src ?? 'unknown'}</div>
      }
      return <img className="story-embedded-image" src={resolvedSrc} alt={alt ?? ''} />
    }
  }

  function canGoToStep(step: WorkflowStep): boolean {
    if (step === 1) return Boolean(timelineMarkdown)
    if (step === 2) return Boolean(storyMarkdown)
    if (step === 3) return Boolean(storyMarkdown)
    return false
  }

  const stepContent = workflowStep === 1
    ? (timelineMarkdown ?? '原始 timeline 尚未生成。')
    : workflowStep === 2
      ? (storyMarkdown ?? '尚未生成 story.md。请在录制页配置 AI Key 后重新分析，或检查 API 配置。')
      : (skillMarkdown ?? (creatingSkill ? (skillProgress ?? '正在创作 Skill...') : '点击下方按钮，使用 skill-creator 从 story 生成可执行 Skill。'))

  if (loading) {
    return (
      <div className="timeline-page">
        <div className="loading-state">
          <div className="loading-spinner" />
          <p>加载工作流...</p>
        </div>
      </div>
    )
  }

  return (
    <div className="timeline-page">
      <div className="timeline-toolbar">
        <div className="document-meta">
          <button className="btn-back" onClick={() => navigate(-1)}>← 返回</button>
          <div className="workflow-stepper">
            {([1, 2, 3] as WorkflowStep[]).map((step) => (
              <button
                key={step}
                type="button"
                className={`workflow-step${workflowStep === step ? ' active' : ''}${canGoToStep(step) ? '' : ' locked'}`}
                disabled={!canGoToStep(step)}
                onClick={() => canGoToStep(step) && setWorkflowStep(step)}
              >
                <span className="workflow-step-num">{step}</span>
                {WORKFLOW_LABELS[step]}
              </button>
            ))}
          </div>
        </div>
        <div className="toolbar-actions">
          {workflowStep === 3 && skillMarkdown && (
            <button className="btn-secondary" onClick={handleOpenSkillJson}>打开 skill.json</button>
          )}
          {session?.directoryPath && (
            <button className="btn-secondary" onClick={() => window.api.invoke(IPC.OPEN_DIRECTORY, session.directoryPath)}>
              打开文件夹
            </button>
          )}
        </div>
      </div>

      {session?.title && (
        <div className="skill-goal-banner">
          <span className="skill-goal-label">技能目标</span>
          <p>{session.title}</p>
        </div>
      )}

      {(playbackUrl || audioUrl) && workflowStep === 1 && (
        <div className="asset-panel">
          {playbackUrl && (
            <div className="asset-card">
              <h3>{playbackLabel}</h3>
              {playbackKind === 'video' ? (
                <video className="media-player" controls src={playbackUrl} preload="metadata" />
              ) : (
                <audio className="media-player audio-player" controls src={playbackUrl} preload="metadata" />
              )}
            </div>
          )}
        </div>
      )}

      {workflowStep === 2 && storySummary && (
        <div className="story-summary-card">
          <h3>{storySummary.title}</h3>
          <div className="story-summary-meta">
            <span>{storySummary.durationLabel}</span>
            <span>{storySummary.stepCount} 个步骤</span>
          </div>
          {storySummary.goal && <p className="story-summary-goal">{storySummary.goal}</p>}
          {storySummary.preview && storySummary.preview !== storySummary.goal && (
            <p className="story-summary-preview">{storySummary.preview}</p>
          )}
        </div>
      )}

      {keyframes.length > 0 && workflowStep === 1 && (
        <div className="keyframe-strip">
          {keyframes.map((kf) => (
            <div key={kf.filename} className="keyframe-thumb" title={formatTimestamp(kf.timestamp)}>
              {keyframeUrls[kf.filename] && (
                <img className="keyframe-image" src={keyframeUrls[kf.filename]} alt={kf.filename} />
              )}
              <span className="kf-ts">{formatTimestamp(kf.timestamp)}</span>
            </div>
          ))}
        </div>
      )}

      <div className="timeline-content timeline-markdown">
        {workflowStep === 3 && creatingSkill && !skillMarkdown ? (
          <div className="skill-creating">
            <div className="loading-spinner" />
            <p>{skillProgress ?? '正在使用 skill-creator 生成 Skill...'}</p>
          </div>
        ) : (
          <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents}>
            {stepContent}
          </ReactMarkdown>
        )}
        {skillError && <p className="error-msg">{skillError}</p>}
      </div>

      <div className="workflow-footer">
        {workflowStep === 1 && storyMarkdown && (
          <button className="btn-primary" onClick={() => setWorkflowStep(2)}>
            下一步：查看流程理解
          </button>
        )}
        {workflowStep === 1 && !storyMarkdown && (
          <p className="hint">story.md 未生成（需配置 AI）。你仍可查看上方原始 timeline。</p>
        )}
        {workflowStep === 2 && !skillMarkdown && (
          <button
            className="btn-primary"
            onClick={handleCreateSkill}
            disabled={creatingSkill || !storyMarkdown}
          >
            {creatingSkill ? '创作中...' : '开始创作记忆技能'}
          </button>
        )}
        {workflowStep === 2 && skillMarkdown && (
          <button className="btn-primary" onClick={() => setWorkflowStep(3)}>查看已生成的 Skill</button>
        )}
        {workflowStep === 3 && !skillMarkdown && !creatingSkill && (
          <button className="btn-primary" onClick={handleCreateSkill}>开始创作记忆技能</button>
        )}
      </div>
    </div>
  )
}

async function loadSessionAsset(sessionId: string, relativePath: string): Promise<{ url: string; mimeType: string } | null> {
  const asset = await window.api.invoke(IPC.GET_SESSION_ASSET, { sessionId, relativePath }) as SessionAsset | null
  if (!asset) return null
  const bytes = asset.data instanceof Uint8Array ? asset.data : new Uint8Array(asset.data as unknown as ArrayBuffer)
  const blob = new Blob([new Uint8Array(bytes)], { type: asset.mimeType })
  return { url: URL.createObjectURL(blob), mimeType: asset.mimeType }
}

function formatTimestamp(ms: number): string {
  const totalSec = Math.floor(ms / 1000)
  const m = Math.floor(totalSec / 60)
  const s = totalSec % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

function resolveStoryImageSrc(src: string | undefined, keyframeUrls: Record<string, string>): string | null {
  if (!src) return null
  const normalizedSrc = src.replace(/^\.\//, '')
  if (!normalizedSrc.startsWith('keyframes/')) return null
  return keyframeUrls[normalizedSrc.slice('keyframes/'.length)] ?? null
}
