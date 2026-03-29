import { useState, useEffect } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { IPC } from '@shared/ipc-channels'
import type { Keyframe } from '@shared/types'
import './TimelinePage.css'

export default function TimelinePage(): JSX.Element {
  const { sessionId } = useParams<{ sessionId: string }>()
  const navigate = useNavigate()
  const [markdown, setMarkdown] = useState<string | null>(null)
  const [editMode, setEditMode] = useState(false)
  const [editContent, setEditContent] = useState('')
  const [keyframes, setKeyframes] = useState<Keyframe[]>([])
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!sessionId) return
    Promise.all([
      window.api.invoke(IPC.GET_TIMELINE, sessionId) as Promise<string | null>,
      window.api.invoke(IPC.GET_KEYFRAMES, sessionId) as Promise<Keyframe[]>
    ]).then(([md, kfs]) => {
      setMarkdown(md)
      setEditContent(md ?? '')
      setKeyframes(kfs ?? [])
    })
  }, [sessionId])

  async function handleSave(): Promise<void> {
    if (!sessionId) return
    setSaving(true)
    await window.api.invoke(IPC.SAVE_TIMELINE, { sessionId, content: editContent })
    setMarkdown(editContent)
    setEditMode(false)
    setSaving(false)
  }

  if (!markdown) {
    return (
      <div className="timeline-page">
        <p className="loading">加载时间线中...</p>
      </div>
    )
  }

  return (
    <div className="timeline-page">
      <div className="timeline-toolbar">
        <button className="btn-back" onClick={() => navigate(-1)}>← 返回</button>
        <div className="toolbar-actions">
          {editMode ? (
            <>
              <button className="btn-secondary" onClick={() => setEditMode(false)}>取消</button>
              <button className="btn-primary" onClick={handleSave} disabled={saving}>
                {saving ? '保存中...' : '保存'}
              </button>
            </>
          ) : (
            <button className="btn-secondary" onClick={() => { setEditContent(markdown); setEditMode(true) }}>
              编辑
            </button>
          )}
        </div>
      </div>

      {keyframes.length > 0 && (
        <div className="keyframe-strip">
          {keyframes.map((kf) => (
            <div key={kf.filename} className="keyframe-thumb" title={formatTimestamp(kf.timestamp)}>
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
        <pre className="timeline-content">{markdown}</pre>
      )}
    </div>
  )
}

function formatTimestamp(ms: number): string {
  const totalSec = Math.floor(ms / 1000)
  const m = Math.floor(totalSec / 60)
  const s = totalSec % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}
