import initSqlJs from 'sql.js'
import type { Database } from 'sql.js'
import { readFileSync, writeFileSync, existsSync } from 'fs'
import { join } from 'path'
import { app } from 'electron'
import { getDataRoot } from './file-store'
import type { RecordingSession, RecordingStatus } from '@shared/types'

let db: Database | null = null
let dbFilePath: string

function getWasmPath(): string {
  return app.isPackaged
    ? join(process.resourcesPath, 'app.asar.unpacked', 'node_modules', 'sql.js', 'dist', 'sql-wasm.wasm')
    : join(app.getAppPath(), 'node_modules', 'sql.js', 'dist', 'sql-wasm.wasm')
}

export async function initDatabase(): Promise<void> {
  dbFilePath = join(getDataRoot(), 'omyskills.db')
  const SQL = await initSqlJs({ locateFile: () => getWasmPath() })
  db = existsSync(dbFilePath)
    ? new SQL.Database(readFileSync(dbFilePath))
    : new SQL.Database()

  db.run(`
    CREATE TABLE IF NOT EXISTS recordings (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      start_time INTEGER NOT NULL,
      end_time INTEGER,
      duration_ms INTEGER,
      status TEXT NOT NULL DEFAULT 'recording',
      directory_path TEXT NOT NULL,
      error_message TEXT,
      created_at INTEGER NOT NULL DEFAULT (strftime('%s','now') * 1000)
    )
  `)
  db.run(`CREATE INDEX IF NOT EXISTS recordings_start_time ON recordings(start_time DESC)`)
  persist()
}

function getDb(): Database {
  if (!db) throw new Error('Database not initialized')
  return db
}

function persist(): void {
  writeFileSync(dbFilePath, Buffer.from(getDb().export()))
}

function rowToSession(row: Record<string, unknown>): RecordingSession {
  return {
    id: row['id'] as string,
    title: row['title'] as string,
    startTime: row['start_time'] as number,
    endTime: row['end_time'] as number | undefined,
    durationMs: row['duration_ms'] as number | undefined,
    status: row['status'] as RecordingStatus,
    directoryPath: row['directory_path'] as string,
    errorMessage: row['error_message'] as string | undefined
  }
}

export function createSession(session: Pick<RecordingSession, 'id' | 'title' | 'startTime' | 'status' | 'directoryPath'>): void {
  getDb().run(
    `INSERT INTO recordings (id, title, start_time, status, directory_path) VALUES (?, ?, ?, ?, ?)`,
    [session.id, session.title, session.startTime, session.status, session.directoryPath]
  )
  persist()
}

export function updateSessionOnStop(id: string, endTime: number, durationMs: number): void {
  getDb().run(
    `UPDATE recordings SET end_time = ?, duration_ms = ?, status = 'processing' WHERE id = ?`,
    [endTime, durationMs, id]
  )
  persist()
}

export function updateSessionStatus(id: string, status: RecordingStatus, errorMessage?: string): void {
  getDb().run(
    `UPDATE recordings SET status = ?, error_message = ? WHERE id = ?`,
    [status, errorMessage ?? null, id]
  )
  persist()
}

export function updateSessionTitle(id: string, title: string): void {
  getDb().run(`UPDATE recordings SET title = ? WHERE id = ?`, [title, id])
  persist()
}

export function getSession(id: string): RecordingSession | null {
  const stmt = getDb().prepare(`SELECT * FROM recordings WHERE id = ?`)
  stmt.bind([id])
  if (!stmt.step()) { stmt.free(); return null }
  const row = stmt.getAsObject() as Record<string, unknown>
  stmt.free()
  return rowToSession(row)
}

export function listSessions(): RecordingSession[] {
  const result = getDb().exec(`SELECT * FROM recordings ORDER BY start_time DESC`)
  if (!result.length) return []
  const { columns, values } = result[0]
  return values.map(row => {
    const obj: Record<string, unknown> = {}
    columns.forEach((col, i) => { obj[col] = row[i] })
    return rowToSession(obj)
  })
}

export function deleteSession(id: string): void {
  getDb().run(`DELETE FROM recordings WHERE id = ?`, [id])
  persist()
}
