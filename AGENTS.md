# AI Agent Instructions — OMySkills

This file provides context and conventions for AI coding agents (GitHub Copilot, Claude, etc.) working in this repository.

---

## Project Purpose

OMySkills is a cross-platform Electron desktop app that records a user's workflow (screen + audio + browser URLs + window events + structured action/observation events), extracts keyframes, transcribes audio via Whisper or Alibaba Cloud FunASR, and generates timeline, story, and executable Skill documents (skill.md + skill.json). Text generation uses Anthropic or DeepSeek (OpenAI-compatible); frame descriptions use Anthropic or DashScope vision. Audio-only mode lets users record without screen capture and use manual screenshots instead. The goal is to help non-technical SMB users document and automate their workflows.

---

## Repository Structure

```
desktop/                    Electron app (the only shipping code right now)
  src/
    main/                   Electron main process (Node.js / Electron runtime)
      analysis/             Whisper client, OSS uploader, FunASR client, intent extractor, LLM client, pipeline
      ipc/                  IPC handlers (all main↔renderer communication)
      processing/           FFmpeg frame extraction, pixelmatch diff, keyframe selection, intent-frame extractor
      recording/            Screen recorder, browser monitors, event collector
      storage/              sql.js database, file-store path helpers
    preload/                Context bridge (exposes window.api to renderer)
    renderer/src/           React UI
      hooks/                useRecorder hook
      pages/                RecordingPage, TimelinePage, HistoryPage
    shared/                 Types and IPC channel constants shared by main + renderer
  electron.vite.config.ts
  electron-builder.yml
  package.json

docs/                       Documentation (maintained by doc-sync skill)
openspec/                   Feature specs and change tracking
  changes/                  One folder per feature; each has proposal/design/specs/tasks
  config.yaml               OpenSpec project context
.github/
  prompts/                  VS Code prompt files for OpenSpec commands
  skills/                   Reusable AI skill definitions
```

---

## Key Conventions

### Language & Style
- **TypeScript strict mode** throughout — no `any`, use proper types from `src/shared/types.ts`
- IPC channel names are constants in `src/shared/ipc-channels.ts` — never use raw strings
- Main process code must never import renderer-side modules and vice versa
- Shared types live in `src/shared/` and are imported by both sides

### IPC Pattern
- All main↔renderer communication goes through `window.api.invoke(IPC.CHANNEL, payload)` (renderer) and `ipcMain.handle(IPC.CHANNEL, handler)` (main)
- No `nodeIntegration: true`, no direct Node access from renderer
- New IPC channels: add the constant to `ipc-channels.ts`, add the handler in `ipc/handlers.ts`, call from renderer via `window.api.invoke`

### Database
- Uses **sql.js** (SQLite WASM) — synchronous-style API but `initDatabase()` is async
- All writes call `persist()` immediately after to flush to disk
- `db` is a module-level singleton in `storage/database.ts`

### File Storage
- User data lives in `~/OMySkills/recordings/<sessionId>/`
- Path helpers are in `storage/file-store.ts` — always use these, never build paths manually

### Error Handling
- Errors in IPC handlers propagate to renderer as rejected promises — renderer shows them in UI
- Analysis errors update session status to `'error'` in the database
- Never swallow errors silently in the main process

### Build
- `pnpm dev` — Electron + Vite HMR dev mode
- `pnpm build` — production bundle (output to `out/`)
- `pnpm typecheck` — run before committing
- `pnpm dist:mac` / `pnpm dist:win` — create distributables

### Platform-specific code
- macOS-only files: `browser-monitor-mac.ts`, `window-monitor.ts` (uses AppleScript)
- Windows-only files: `browser-monitor-win.ts` (uses PowerShell)
- Platform dispatcher: `browser-monitor.ts` selects based on `process.platform`

---

## Feature Development Workflow

Use **OpenSpec** for all non-trivial features:

1. `/opsx:explore` — think through the problem first
2. `/opsx:propose` — generate proposal + specs + tasks
3. `/opsx:apply` — implement tasks tracking progress in `tasks.md`
4. `/opsx:archive` — archive completed change, run doc-sync

Do **not** create ad-hoc files or make sweeping refactors outside of an openspec change.

---

## What NOT to Do

- Do not add `nodeIntegration: true` — security risk
- Do not store API keys anywhere other than the renderer's `localStorage`
- Do not import `electron` in renderer code
- Do not use `node:sqlite` — Electron's bundled Node v20 does not include it; use `sql.js`
- Do not skip `pnpm typecheck` before considering work complete
- Do not hardcode paths — always use helpers from `file-store.ts`

---

## Audio-Only Mode & FunASR

### Audio-Only Recording

Users can enable **仅录音（不录屏）** on the Recording page to skip video capture entirely:
- `StartRecordingPayload.audioOnly = true` — `useRecorder` skips video stream setup
- `STOP_RECORDING` receives `videoBuffer: null`; the handler writes no `video.webm`
- Analysis pipeline detects `!existsSync(videoPath)` — all FFmpeg/frame-extraction steps are skipped
- Manual screenshots (`manual_<relativeMs>.jpg`) in `analysis/keyframes/` are loaded instead via `loadManualKeyframes()`
- The global shortcut **⌘⇧S** (macOS) / **Ctrl+Shift+S** (Windows) is always registered for this purpose

### Screenshot Shortcut

- Registered by `globalShortcut` inside `START_RECORDING` handler; unregistered in `STOP_RECORDING`
- Main process captures via `desktopCapturer`, saves JPEG to `analysis/keyframes/manual_<relativeMs>.jpg`
- Updates `keyframes.json` manifest in real time (creates it if absent)
- Sends `IPC.SCREENSHOT_TAKEN` push event to renderer for toast feedback
- `KeyframeTrigger` type includes `'manual'` for these frames

### FunASR Audio-Driven Path

The pipeline uses FunASR when all five OSS + DashScope keys are configured. Two additional keys enable a custom intent-extraction LLM (optional; falls back to direct segment mapping if absent).

| localStorage key | Required | Purpose |
|------------------|----------|---------|
| `omyskills_dashscope_api_key` | Yes | Alibaba Cloud DashScope (FunASR) |
| `omyskills_oss_access_key` | Yes | Alibaba Cloud OSS Access Key |
| `omyskills_oss_secret_key` | Yes | Alibaba Cloud OSS Secret Key |
| `omyskills_oss_bucket` | Yes | OSS bucket name |
| `omyskills_oss_region` | Yes | OSS region (e.g. `oss-cn-hangzhou`) |
| `omyskills_intent_llm_api_key` | No | Intent extraction model API key |
| `omyskills_intent_llm_base_url` | No | Intent extraction model base URL |

Flow: OSS upload → DashScope async transcription → intent extraction (LLM) → intent-driven keyframe extraction → timeline / story / skill generation (Anthropic or DeepSeek text; DashScope or Anthropic vision).

When FunASR config is absent, the pipeline falls back to OpenAI Whisper + visual keyframe selection.

### Domestic AI Stack (DeepSeek / DashScope Vision)

| localStorage key | Required | Purpose |
|------------------|----------|---------|
| `omyskills_deepseek_api_key` | No* | DeepSeek text model (timeline/story/intent/skill) |
| `omyskills_deepseek_base_url` | No | DeepSeek API base (default `https://api.deepseek.com`) |
| `omyskills_text_model` | No | Text model id (default `deepseek-v4-flash`) |
| `omyskills_vision_model` | No | DashScope vision model for `describeFrame` |
| `omyskills_vision_base_url` | No | Vision API base (default DashScope compatible-mode) |

\*When DeepSeek is configured, it takes priority over Anthropic for text; intent extraction also uses DeepSeek. Vision requires `omyskills_dashscope_api_key` (FunASR) + `omyskills_vision_model`. Frame analysis is capped at **18 images** per session via `selectFramesForAnalysis()` (priority: intent > action > event > visual > manual).

### Structured Action Events

During recording, external integrations can append structured events via `IPC.APPEND_RECORDING_EVENT`:
- **action** — includes `actionType`, `target`, optional `params`/`result`; default auto-screenshot `action_<ms>.jpg` (`triggerType: 'action'`)
- **observation** — contextual notes without screenshot

Events write to `events.jsonl` in parallel with video. `alignStreams()` uses dual-anchor (keyframe first, then action/observation). Action summaries flow into story signals and Skill generation prompts.

### Skill Output

After story generation, pipeline Step 9 writes:
- `analysis/skill.md` — human-readable procedure (TimelinePage **Skill** tab)
- `analysis/skill.json` — machine spec with `executionRoute` (api/dom/accessibility/computer-use/manual) and `verify` assertions

IPC: `GET_SKILL`, `OPEN_SKILL_JSON`. Screenshot refs in skill.json are limited to the same ≤18 frame budget as analysis.

### FunASR Debug Artifacts

All intermediate artifacts are persisted to `analysis/funasr/` inside the session directory for debugging:

| File | Contents |
|------|----------|
| `trace.json` | OSS upload result + DashScope task submission record |
| `poll-history.json` | Full poll log — one entry per poll with status + raw API response |
| `transcription-raw.json` | Verbatim JSON downloaded from `transcription_url` (pre-normalization) |
| `raw-result.json` | Normalized `FunAsrResultJson` (sentences + words) |
| `transcript.json` | Mapped OMySkills `Transcript` (segments with `start`/`end`/`text`) |

Use `getSessionFunAsrDir(sessionId)` from `storage/file-store.ts` to get this directory path.
