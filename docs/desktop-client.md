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
                         │     intent-frame-extractor.ts  extract frames at intent timestamps
                         │     data-aligner.ts          merge keyframes + transcript + events
                         │
                         ├── analysis/
                         │     whisper-client.ts        Whisper API → transcript.json
                         │     oss-uploader.ts          upload audio.webm to Alibaba Cloud OSS
                         │     funasr-client.ts         DashScope async transcription + artifact persistence
                         │     intent-extractor.ts      LLM intent point extraction from transcript
                         │     llm-client.ts            Claude Haiku/Sonnet
                         │     pipeline.ts              full orchestration (FunASR + visual fallback)
                         │
                         └── storage/
                               database.ts              sql.js SQLite session store
                               file-store.ts            ~/OMySkills/recordings/ helpers
```

---

## Data Flow

```
Start recording
  └─► screen-recorder    enumerate sources → renderer picks one (skipped in audio-only mode)
  └─► event-collector    starts polling browser URL + active window every 1.5s
  └─► file-monitor       watches ~/Downloads for new files
  └─► useRecorder        MediaRecorder (video WebM + audio track; audio-only skips video)
  └─► globalShortcut     ⌘⇧S / Ctrl+Shift+S registered for manual screenshots

Manual screenshot (during recording)
  └─► desktopCapturer    captures full screen → manual_<relativeMs>.jpg
  └─► keyframes.json     entry appended immediately (triggerType: 'manual')
  └─► renderer           SCREENSHOT_TAKEN event → toast notification

Stop recording
  └─► renderer sends ArrayBuffers over IPC to main (videoBuffer null in audio-only mode)
  └─► main saves audio.webm (+ video.webm if present) to session directory
  └─► event-collector stops, flushes events.jsonl
  └─► globalShortcut     ⌘⇧S / Ctrl+Shift+S unregistered

Analysis pipeline — audio-driven path (FunASR + OSS configured)
  1. oss-uploader        upload audio.webm to Alibaba Cloud OSS
  2. funasr-client       DashScope async transcription → transcript.json
  3. intent-extractor    LLM extracts intent points with timestamps
  4. intent-frame-extractor  extract video frames at intent timestamps
     (audio-only: skip — use manual screenshots already in keyframes/)
  5. llm-client          Claude Haiku describes each keyframe image
  6. data-aligner        merge keyframes + transcript segments + events
  7. llm-client          Claude Sonnet generates timeline.md (operation log)
  8. llm-client          Claude Sonnet generates story.md (Skill-generation narrative)
  9. database            session status → 'complete'

Analysis pipeline — visual fallback path (no FunASR config)
  1. frame-extractor     ffmpeg → frames/ directory (2fps JPEGs)
     (audio-only: skip — use manual screenshots)
  2. keyframe-selector   select significant frames → analysis/ + keyframes.json
  3. whisper-client      upload audio → transcript.json
  4. llm-client          Claude Haiku describes each keyframe image
  7. data-aligner        merge keyframes + transcript segments + events chronologically
  8. llm-client          Claude Sonnet generates timeline.md (operation log)
  9. llm-client          Claude Sonnet generates story.md (Skill-generation narrative)
  10. database           session status → 'complete'
```

---

## Session Directory Structure

Each recording session creates a directory at `~/OMySkills/recordings/<sessionId>/`:

```
<sessionId>/
  video.webm             raw screen recording (absent in audio-only mode)
  audio.webm             raw microphone recording
  events.jsonl           browser URL / window / file events (one JSON per line)
  frames/                raw FFmpeg-extracted frames (2fps JPEGs) — temp
  analysis/
    keyframes/           selected significant frames (JPEGs)
                         manual_<relativeMs>.jpg — screenshots captured via shortcut
    keyframes.json       keyframe manifest with timestamps and trigger reasons
                         triggerType: 'visual' | 'event' | 'fallback' | 'intent' | 'manual'
    transcript.json      Whisper / FunASR output with timestamped segments
    timeline.md          final AI-generated timeline document (operation log)
    story.md             Skill-generation workflow narrative with embedded images
    funasr/              DashScope async job artifacts (audio-driven path only)
      trace.json         upload + submit phase record (ossUrl, taskId, submitResponse)
      poll-history.json  full poll log with status + raw API response per poll
      transcription-raw.json  verbatim JSON downloaded from the transcription_url
      raw-result.json    normalized FunAsrResultJson (sentences + words)
      transcript.json    mapped OMySkills Transcript (segments with start/end/text)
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

### Analysis Paths

The pipeline selects one of two paths at runtime:

| Path | Condition | Transcription | Keyframe source |
|------|-----------|---------------|-----------------|
| **Audio-driven** | FunASR + OSS all configured | Alibaba Cloud DashScope FunASR | Intent-extracted video frames (or manual screenshots in audio-only mode) |
| **Visual fallback** | No FunASR config | OpenAI Whisper | FFmpeg 2fps frames → pixelmatch selection (or manual screenshots in audio-only mode) |

### Audio-Only Mode

When the user checks **仅录音（不录屏）** before starting:
- No screen video is captured or saved
- Manual screenshots taken with the global shortcut become the only keyframes
- The pipeline skips all FFmpeg/video steps and loads `manual_*.jpg` files directly from `analysis/keyframes/`
- Audio transcription and LLM timeline generation proceed normally

### Manual Screenshot Shortcut

During any recording session (video or audio-only), press **⌘⇧S** (macOS) or **Ctrl+Shift+S** (Windows/Linux) to capture and save a screenshot instantly.

- The shortcut is registered by `globalShortcut` when recording starts and unregistered on stop
- Each screenshot is saved as `manual_<relativeMs>.jpg` in `analysis/keyframes/`
- The keyframes manifest is updated in real time; the renderer shows a "截图已保存 ✓" toast
- `triggerType` for these keyframes is `'manual'`

### Models

| Task | Model | Approx tokens/call |
|------|-------|-------------------|
| Frame description | `claude-haiku-4-5` | ~300 output |
| Timeline synthesis | `claude-sonnet-4-5` | ~4096 output |
| Audio transcription (fallback) | `whisper-1` (OpenAI) | — |
| Audio transcription (primary) | DashScope FunASR async | — |
| Intent extraction | configurable via `intentLlmBaseUrl` | ~500 output |

### API Key Setup

Keys are stored in the renderer's `localStorage` — never sent to any server other than the respective AI API.

| localStorage key | Purpose |
|------------------|---------|
| `omyskills_llm_api_key` | Anthropic key (Claude Haiku + Sonnet) |
| `omyskills_whisper_api_key` | OpenAI key (Whisper); falls back to LLM key if blank |
| `omyskills_dashscope_api_key` | Alibaba Cloud DashScope key (FunASR) |
| `omyskills_oss_access_key` | Alibaba Cloud OSS Access Key |
| `omyskills_oss_secret_key` | Alibaba Cloud OSS Secret Key |
| `omyskills_oss_bucket` | OSS bucket name |
| `omyskills_oss_region` | OSS region (e.g. `oss-cn-hangzhou`) |
| `omyskills_intent_llm_api_key` | Intent extraction model API key (optional) |
| `omyskills_intent_llm_base_url` | Intent extraction model base URL (optional) |

Configure via the ⚙ icon on the Recording page. The audio-driven path (FunASR) activates automatically when all four OSS fields + DashScope key are non-empty.

### Output documents

| File | Role | Generator |
|------|------|----------|
| `analysis/timeline.md` | Operation log — ordered record of events, screenshots, and transcript | Claude Sonnet |
| `analysis/story.md` | Workflow narrative — human-readable, AI-consumable procedure document for Skill generation; screenshots embedded as `![…](keyframes/<file>)` | Claude Sonnet |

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
- Audio-only mode requires manual screenshots for visual context; without them the timeline has no image references
- Whisper is skipped if no audio track was captured
- Analysis runs client-side network calls — requires internet connection
- Windows browser URL capture requires Chrome or Edge (not Firefox)
- `pnpm install` requires `pnpm approve-builds` or the `onlyBuiltDependencies` setting for `esbuild`, `sharp`, and `ffmpeg-static`
- The screenshot shortcut (`⌘⇧S` / `Ctrl+Shift+S`) is registered globally and may conflict with other apps
