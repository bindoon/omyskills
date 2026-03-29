# Desktop Client

Electron desktop application for recording workflows and generating AI-powered timeline documents.

**Status**: Phase 0 — internal use (Mac + Windows)
**Location**: `desktop/`

---

## Architecture Overview

```
Renderer (React)          Main Process (Node/Electron)
─────────────────         ──────────────────────────────
RecordingPage   ──IPC──►  ipc/handlers.ts
TimelinePage             │
HistoryPage              ├── recording/
                         │     screen-recorder.ts       desktopCapturer sources + permissions
useRecorder hook         │     browser-monitor.ts       URL capture (Mac/Win dispatch)
(MediaRecorder)          │     window-monitor.ts        active app title
                         │     file-monitor.ts          Downloads folder watcher
                         │     event-collector.ts       unified JSONL event log
                         │
                         ├── processing/
                         │     frame-extractor.ts       FFmpeg → JPEG frames at 2fps
                         │     frame-diff.ts            pixelmatch pixel diff
                         │     keyframe-selector.ts     visual + event + time fallback
                         │     data-aligner.ts          merge keyframes + transcript + events
                         │
                         ├── analysis/
                         │     whisper-client.ts        Whisper API → transcript.json
                         │     llm-client.ts            Claude Haiku/Sonnet
                         │     pipeline.ts              full orchestration
                         │
                         └── storage/
                               database.ts              sql.js SQLite session store
                               file-store.ts            ~/OMySkills/recordings/ helpers
```

---

## Data Flow

```
Start recording
  └─► screen-recorder    enumerate sources → renderer picks one
  └─► event-collector    starts polling browser URL + active window every 1.5s
  └─► file-monitor       watches ~/Downloads for new files
  └─► useRecorder        MediaRecorder (video WebM + audio track)

Stop recording
  └─► renderer sends ArrayBuffers over IPC to main
  └─► main saves video.webm + audio.webm to session directory
  └─► event-collector stops, flushes events.jsonl

Analysis pipeline (async, progress sent back via IPC events)
  1. frame-extractor     ffmpeg → frames/ directory (2fps JPEGs)
  2. keyframe-selector   select significant frames → analysis/ directory + keyframes.json
  3. whisper-client      upload audio → transcript.json
  4. llm-client          Claude Haiku describes each keyframe image
  5. data-aligner        merge keyframes + transcript segments + events chronologically
  6. llm-client          Claude Sonnet generates timeline.md
  7. database            session status → 'complete'
```

---

## Session Directory Structure

Each recording session creates a directory at `~/OMySkills/recordings/<sessionId>/`:

```
<sessionId>/
  video.webm             raw screen recording
  audio.webm             raw microphone recording (optional)
  events.jsonl           browser URL / window / file events (one JSON per line)
  frames/                raw FFmpeg-extracted frames (2fps JPEGs) — temp
  analysis/
    keyframes/           selected significant frames (JPEGs)
    keyframes.json       keyframe manifest with timestamps and trigger reasons
    transcript.json      Whisper output with timestamped segments
    timeline.md          final AI-generated timeline document
```

---

## IPC Channels

All channels are constants in `src/shared/ipc-channels.ts`.

| Channel | Direction | Purpose |
|---------|-----------|---------|
| `GET_SOURCES` | invoke | List available screen sources |
| `CHECK_PERMISSIONS` | invoke | macOS screen/mic permission status |
| `OPEN_PERMISSIONS` | invoke | Open System Preferences privacy pane |
| `START_RECORDING` | invoke | Create session, start event collection |
| `STOP_RECORDING` | invoke | Save video/audio, stop event collection |
| `GET_RECORDING_STATUS` | invoke | Active session ID + base timestamp |
| `START_ANALYSIS` | invoke | Kick off async analysis pipeline |
| `ANALYSIS_PROGRESS` | on (renderer listens) | Progress updates during analysis |
| `LIST_SESSIONS` | invoke | All sessions from database |
| `GET_SESSION` | invoke | Single session by ID |
| `DELETE_SESSION` | invoke | Delete session record |
| `UPDATE_SESSION_TITLE` | invoke | Rename a session |
| `GET_TIMELINE` | invoke | Read `timeline.md` as string |
| `SAVE_TIMELINE` | invoke | Write edited timeline back to disk |
| `GET_KEYFRAMES` | invoke | Read `keyframes.json` manifest |
| `OPEN_DIRECTORY` | invoke | `shell.openPath()` for a directory |

---

## Database Schema

sql.js SQLite database at `~/OMySkills/omyskills.db`.

```sql
CREATE TABLE recordings (
  id             TEXT PRIMARY KEY,       -- e.g. "rec-20260329-143012-abc"
  title          TEXT NOT NULL,
  start_time     INTEGER NOT NULL,       -- Unix ms
  end_time       INTEGER,               -- Unix ms, null while recording
  duration_ms    INTEGER,
  status         TEXT NOT NULL,         -- recording | processing | complete | error
  directory_path TEXT NOT NULL,
  error_message  TEXT
);
```

---

## AI Integration

### Models

| Task | Model | Approx tokens/call |
|------|-------|-------------------|
| Frame description | `claude-haiku-4-5` | ~300 output |
| Timeline synthesis | `claude-sonnet-4-5` | ~4096 output |
| Audio transcription | `whisper-1` (OpenAI) | — |

### API Key Setup

Keys are stored in the renderer's `localStorage` — never sent to any server other than the respective AI API.

- `omyskills_llm_api_key` — Anthropic key (used for Claude Haiku + Sonnet)
- `omyskills_whisper_key` — OpenAI key (Whisper); falls back to the Anthropic key field if blank

Configure via the ⚙ icon on the Recording page.

### Timeline output format

Claude Sonnet is prompted to output a structured Markdown timeline in Chinese, following the OMySkills Skill format — numbered steps, each with: timestamp, action summary, browser URL (if applicable), transcript excerpt, and keyframe reference.

---

## Build & Distribution

```bash
pnpm dev          # dev mode (Electron + Vite HMR)
pnpm build        # production bundle → out/
pnpm dist:mac     # .dmg (x64 + arm64 universal)
pnpm dist:win     # .exe (NSIS installer, x64)
```

### macOS Requirements
- Hardened runtime enabled
- `resources/entitlements.mac.plist` grants microphone + screen capture entitlements
- User must grant Screen Recording permission via System Settings on first launch

### Known Limitations (Phase 0)
- Whisper is skipped if no audio track was captured
- Analysis runs client-side network calls — requires internet connection
- Windows browser URL capture requires Chrome or Edge (not Firefox)
- `pnpm install` requires `pnpm approve-builds` or the `onlyBuiltDependencies` setting for `esbuild`, `sharp`, and `ffmpeg-static`
