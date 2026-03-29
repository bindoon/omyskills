# OMySkills

AI 工作流自动化平台 — 录屏理解需求 → AI 生成结构化时间线 → 倒推生成可运行的 Skill。

面向中小企业，无需技术背景，无需写代码。

---

## Repository Layout

```
desktop/        Electron desktop client (Mac + Windows)
docs/           Product and technical documentation
openspec/       Feature specs, proposals, and change tracking
.github/        AI agent customization (skills, prompts)
```

---

## Quick Start (Desktop Client)

```bash
cd desktop
pnpm install
pnpm dev          # launch in dev mode (Electron + Vite HMR)
pnpm build        # production build
pnpm dist:mac     # package .dmg
pnpm dist:win     # package .exe (NSIS)
```

> **First run**: click ⚙ in the Recording page to set your Anthropic and OpenAI API keys. Keys are stored in localStorage.

### Prerequisites

- Node.js ≥ 18 (system Node — Electron bundles its own v20 runtime)
- pnpm ≥ 9
- macOS: grant Screen Recording + Microphone permissions when prompted
- Windows: Chrome/Edge must be running for browser URL capture to work

---

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Desktop shell | Electron 34 + electron-vite 3 |
| UI | React 18 + React Router 6 + TypeScript |
| Build | Vite 6, electron-builder 25 |
| Database | sql.js (SQLite compiled to WASM) |
| Video processing | ffmpeg-static, pixelmatch, sharp |
| Cloud AI | Anthropic Claude (Haiku + Sonnet), OpenAI Whisper |
| macOS monitoring | AppleScript (browser URL + active window) |
| Windows monitoring | PowerShell UI Automation (browser URL + active window) |

---

## Workflow (how it works)

1. **Record** — user starts a recording session; app captures screen video, microphone audio, browser URL changes, active window switches, and Downloads folder events simultaneously
2. **Extract** — after stop, FFmpeg extracts frames at 2fps; pixelmatch selects visually significant keyframes + event-triggered frames
3. **Transcribe** — Whisper API transcribes the audio with timestamps
4. **Analyze** — Claude Haiku describes each keyframe; Claude Sonnet synthesises everything into a structured `timeline.md`
5. **Review** — user views and edits the timeline, then saves it back to disk

---

## Development Workflow (OpenSpec)

This project uses **OpenSpec** for spec-driven feature development.

```bash
# Explore an idea
/opsx:explore

# Propose a new feature (generates proposal + design + specs + tasks)
/opsx:propose

# Implement tasks one by one
/opsx:apply

# Archive a completed change
/opsx:archive
```

Changes live in `openspec/changes/<change-name>/`.

---

## Docs Index

### Product
- [`docs/omyskills.md`](./docs/omyskills.md) — Product vision, market positioning, and roadmap (v0.2)

### Desktop Client
- [`docs/desktop-client.md`](./docs/desktop-client.md) — Architecture, data flow, module reference, and API key setup
