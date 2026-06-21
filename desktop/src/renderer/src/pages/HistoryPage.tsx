import { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { IPC } from '@shared/ipc-channels'
import type { RecordingSession } from '@shared/types'
import './HistoryPage.css'

const STATUS_LABELS: Record<string, string> = {
  idle: '就绪',
  recording: '录制中',
  processing: '分析中',
  complete: '已完成',
  error: '错误'
}

export default function HistoryPage(): JSX.Element {
  const navigate = useNavigate()
  const [sessions, setSessions] = useState<RecordingSession[]>([])

  useEffect(() => {
    window.api.invoke(IPC.LIST_SESSIONS).then((result) => {
      setSessions(result as RecordingSession[])
    })
  }, [])

  async function handleDelete(id: string): Promise<void> {
    if (!confirm('确认删除这条录制记录？')) return
    await window.api.invoke(IPC.DELETE_SESSION, id)
    setSessions((prev) => prev.filter((s) => s.id !== id))
  }

  async function handleOpenDir(session: RecordingSession): Promise<void> {
    await window.api.invoke(IPC.OPEN_DIRECTORY, session.directoryPath)
  }

  return (
    <div className="history-page">
      <div className="history-header">
        <div>
          <h2 className="page-title">录制历史</h2>
          <p className="page-subtitle">查看过往录制、打开流程文档或管理本地会话文件。</p>
        </div>
        {sessions.length > 0 && (
          <span className="history-count">{sessions.length} 条记录</span>
        )}
      </div>

      {sessions.length === 0 ? (
        <div className="empty-state">
          <div className="empty-icon">◎</div>
          <p>暂无录制记录。前往「录制」开始第一次工作流捕获。</p>
        </div>
      ) : (
        <div className="session-list">
          {sessions.map((session) => (
            <div key={session.id} className="session-card">
              <div className="session-info">
                <span className="session-title">{session.title || session.id}</span>
                <span className="session-meta">
                  {formatDate(session.startTime)}
                  {session.durationMs && ` · ${formatDuration(session.durationMs)}`}
                </span>
              </div>
              <div className={`session-status ${session.status}`}>
                {STATUS_LABELS[session.status]}
              </div>
              <div className="session-actions">
                {session.status === 'complete' && (
                  <button
                    className="btn-link"
                    onClick={() => navigate(`/timeline/${session.id}`)}
                  >
                    查看文档
                  </button>
                )}
                <button className="btn-link secondary" onClick={() => handleOpenDir(session)}>
                  打开文件夹
                </button>
                <button className="btn-link danger" onClick={() => handleDelete(session.id)}>
                  删除
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function formatDate(ts: number): string {
  return new Date(ts).toLocaleString('zh-CN', {
    month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit'
  })
}

function formatDuration(ms: number): string {
  const totalSec = Math.floor(ms / 1000)
  const m = Math.floor(totalSec / 60)
  const s = totalSec % 60
  return `${m}分${s}秒`
}
