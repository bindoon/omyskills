import { useState, useEffect } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { IPC } from '@shared/ipc-channels'
import type { Keyframe, RecordingSession } from '@shared/types'
import './TimelinePage.css'

interface SessionAsset {
  mimeType: string
  data: Uint8Array
}

type PlaybackKind = 'video' | 'audio' | null
type DocumentKind = 'story' | 'skill' | 'timeline'

const DOCUMENT_LABELS: Record<DocumentKind, string> = {
  story: '主文档 · story.md',
  skill: '可执行 Skill · skill.md',
  timeline: '兼容回退 · timeline.md'
}

export default function TimelinePage(): JSX.Element {
  const { sessionId } = useParams<{ sessionId: string }>()
  const navigate = useNavigate()
  const [storyMarkdown, setStoryMarkdown] = useState<string | null>(null)
  const [timelineMarkdown, setTimelineMarkdown] = useState<string | null>(null)
  const [skillMarkdown, setSkillMarkdown] = useState<string | null>(null)
  const [documentKind, setDocumentKind] = useState<DocumentKind>('story')
  const [editMode, setEditMode] = useState(false)
  const [editContent, setEditContent] = useState('')
  const [keyframes, setKeyframes] = useState<Keyframe[]>([])
  const [saving, setSaving] = useState(false)
  const [loading, setLoading] = useState(true)
  const [session, setSession] = useState<RecordingSession | null>(null)
  const [playbackUrl, setPlaybackUrl] = useState<string | null>(null)
  const [playbackKind, setPlaybackKind] = useState<PlaybackKind>(null)
  const [playbackLabel, setPlaybackLabel] = useState('录制回放')
  const [audioUrl, setAudioUrl] = useState<string | null>(null)
  const [keyframeUrls, setKeyframeUrls] = useState<Record<string, string>>({})

  useEffect(() => {
    if (!sessionId) return
    Promise.all([
      window.api.invoke(IPC.GET_STORY, sessionId) as Promise<string | null>,
      window.api.invoke(IPC.GET_TIMELINE, sessionId) as Promise<string | null>,
      window.api.invoke(IPC.GET_SKILL, sessionId) as Promise<string | null>,
      window.api.invoke(IPC.GET_KEYFRAMES, sessionId) as Promise<Keyframe[]>,
      window.api.invoke(IPC.GET_SESSION, sessionId) as Promise<RecordingSession | null>
    ]).then(([storyMd, timelineMd, skillMd, kfs, sessionRecord]) => {
      setStoryMarkdown(storyMd)
      setTimelineMarkdown(timelineMd)
      setSkillMarkdown(skillMd)
      setEditContent(storyMd ?? timelineMd ?? '')
      setDocumentKind(storyMd ? 'story' : skillMd ? 'skill' : 'timeline')
      setKeyframes(kfs ?? [])
      setSession(sessionRecord)
      setLoading(false)
    })
  }, [sessionId])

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
        for (const keyframeAsset of keyframeAssets) {
          if (keyframeAsset.asset?.url) URL.revokeObjectURL(keyframeAsset.asset.url)
        }
        if (combinedAsset?.url) URL.revokeObjectURL(combinedAsset.url)
        if (videoAsset?.url) URL.revokeObjectURL(videoAsset.url)
        if (audioAsset?.url) URL.revokeObjectURL(audioAsset.url)
        return
      }

      if (combinedAsset?.url) objectUrls.push(combinedAsset.url)
      if (videoAsset?.url) objectUrls.push(videoAsset.url)
      if (audioAsset?.url) objectUrls.push(audioAsset.url)
      keyframeAssets.forEach((item) => { if (item.asset?.url) objectUrls.push(item.asset.url) })

      const resolvedPlaybackAsset = combinedAsset ?? videoAsset ?? audioAsset
      const resolvedPlaybackKind: PlaybackKind = (combinedAsset || videoAsset)
        ? 'video'
        : audioAsset
          ? 'audio'
          : null

      setPlaybackUrl(resolvedPlaybackAsset?.url ?? null)
      setPlaybackKind(resolvedPlaybackKind)
      setPlaybackLabel(
        combinedAsset
          ? '录制回放'
          : videoAsset
            ? '录屏视频'
            : audioAsset
              ? '录音回放'
              : '录制回放'
      )
      setAudioUrl(!combinedAsset && videoAsset ? (audioAsset?.url ?? null) : null)
      setKeyframeUrls(Object.fromEntries(
        keyframeAssets
          .filter((item) => item.asset?.url)
          .map((item) => [item.filename, item.asset!.url])
      ))
    }

    void loadAssets()

    return () => {
      cancelled = true
      objectUrls.forEach((url) => URL.revokeObjectURL(url))
      setPlaybackUrl(null)
      setPlaybackKind(null)
      setPlaybackLabel('录制回放')
      setAudioUrl(null)
      setKeyframeUrls({})
    }
  }, [sessionId, keyframes])

  async function handleSave(): Promise<void> {
    if (!sessionId) return
    setSaving(true)
    await window.api.invoke(IPC.SAVE_STORY, { sessionId, content: editContent })
    setStoryMarkdown(editContent)
    setDocumentKind('story')
    setEditMode(false)
    setSaving(false)
  }

  async function handleOpenSkillJson(): Promise<void> {
    if (!sessionId) return
    await window.api.invoke(IPC.OPEN_SKILL_JSON, sessionId)
  }

  function switchDocument(kind: DocumentKind): void {
    setDocumentKind(kind)
    setEditMode(false)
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

  const displayMarkdown = documentKind === 'skill'
    ? skillMarkdown
    : documentKind === 'timeline'
      ? timelineMarkdown
      : storyMarkdown ?? timelineMarkdown

  const emptyMessage = documentKind === 'skill'
    ? '本次录制还没有生成 Skill 文档。完成分析后将在 analysis/skill.md 中生成。'
    : '本次录制还没有生成流程文档，但原始文件和本地分析结果已经保存。'

  if (loading) {
    return (
      <div className="timeline-page">
        <p className="loading">加载流程文档中...</p>
      </div>
    )
  }

  return (
    <div className="timeline-page">
      <div className="timeline-toolbar">
        <div className="document-meta">
          <button className="btn-back" onClick={() => navigate(-1)}>← 返回</button>
          <div className="document-tabs">
            {storyMarkdown && (
              <button
                type="button"
                className={`document-tab${documentKind === 'story' ? ' active' : ''}`}
                onClick={() => switchDocument('story')}
              >
                流程故事
              </button>
            )}
            {skillMarkdown && (
              <button
                type="button"
                className={`document-tab${documentKind === 'skill' ? ' active' : ''}`}
                onClick={() => switchDocument('skill')}
              >
                Skill
              </button>
            )}
            {timelineMarkdown && (
              <button
                type="button"
                className={`document-tab${documentKind === 'timeline' ? ' active' : ''}`}
                onClick={() => switchDocument('timeline')}
              >
                时间线
              </button>
            )}
          </div>
          <span className="document-badge">{DOCUMENT_LABELS[documentKind]}</span>
        </div>
        <div className="toolbar-actions">
          {documentKind === 'skill' && skillMarkdown && (
            <button className="btn-secondary" onClick={handleOpenSkillJson}>
              打开 skill.json
            </button>
          )}
          {session?.directoryPath && (
            <button className="btn-secondary" onClick={() => window.api.invoke(IPC.OPEN_DIRECTORY, session.directoryPath)}>
              打开文件夹
            </button>
          )}
          {documentKind === 'story' && (editMode ? (
            <>
              <button className="btn-secondary" onClick={() => setEditMode(false)}>取消</button>
              <button className="btn-primary" onClick={handleSave} disabled={saving}>
                {saving ? '保存中...' : '保存'}
              </button>
            </>
          ) : (
            <button className="btn-secondary" onClick={() => { setEditContent(storyMarkdown ?? ''); setEditMode(true) }}>
              编辑流程文档
            </button>
          ))}
        </div>
      </div>

      {(playbackUrl || audioUrl) && (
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
          {audioUrl && (
            <div className="asset-card">
              <h3>麦克风音频</h3>
              <audio className="media-player audio-player" controls src={audioUrl} preload="metadata" />
            </div>
          )}
        </div>
      )}

      {keyframes.length > 0 && (
        <div className="keyframe-strip">
          {keyframes.map((kf) => (
            <div key={kf.filename} className="keyframe-thumb" title={formatTimestamp(kf.timestamp)}>
              {session?.directoryPath && (
                keyframeUrls[kf.filename] && (
                  <img
                    className="keyframe-image"
                    src={keyframeUrls[kf.filename]}
                    alt={kf.filename}
                  />
                )
              )}
              <span className="kf-ts">{formatTimestamp(kf.timestamp)}</span>
            </div>
          ))}
        </div>
      )}

      {editMode ? (
        <textarea
          className="timeline-editor"
          value={editContent}
          onChange={(e) => setEditContent(e.target.value)}
          spellCheck={false}
        />
      ) : (
        <div className="timeline-content timeline-markdown">
          <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents}>
            {displayMarkdown ?? emptyMessage}
          </ReactMarkdown>
        </div>
      )}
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
  if (!normalizedSrc.startsWith('keyframes/')) {
    return null
  }

  const filename = normalizedSrc.slice('keyframes/'.length)
  return keyframeUrls[filename] ?? null
}
