# Anime Agent Chat

Self-hosted multi-user anime character conversation platform with original and non-original characters, versioned Agent Skills, layered memory, and regression evaluation.

## Prerequisites

### Local development

- Node.js 24+
- pnpm 11+
- Git
- Docker Desktop (PostgreSQL and Redis)

On this machine, use `tools\pnpm.cmd` if `pnpm` is not globally available.

### Full Docker mode

Only Git and Docker Desktop are required.

## Local development

1. Copy `.env.example` to `.env` and replace all placeholder secrets.
2. Run `docker compose up -d`.
3. Run `tools\pnpm.cmd install`.
4. Run `tools\pnpm.cmd db:generate`.
5. Run `tools\pnpm.cmd db:deploy`.
6. Run `tools\pnpm.cmd dev`.

The root `.env` is the single environment file. Do not create another under `apps/api`.

- Web: http://localhost:3000
- API health: http://localhost:3001/api/v1/health
- Agent Skill catalog: http://localhost:3001/api/v1/agent-skills

`pnpm dev` starts the web, API, and memory worker. Keep the terminal open.

## Full Docker deployment

Stop local `pnpm dev` first, then run:

```text
docker compose --profile full up -d --build
```

The API container applies committed Prisma migrations before starting. Persistent PostgreSQL, Redis, and story-image volumes survive ordinary restarts and `docker compose down`. Do not use `docker compose down -v` unless all data should be deleted.

## Verification

```text
pnpm lint
pnpm typecheck
pnpm test
pnpm --filter api test:e2e
pnpm build
```

## Features through P9

- Username/password multi-user instance with first-user admin bootstrap
- Per-user encrypted OpenAI-compatible TEXT and IMAGE model configurations with no default model
- Original and non-original character profiles with immutable versions
- Persistent conversations and SSE streaming responses
- Versioned context, intent, response, evaluation, and memory Skills
- Layered context budgets, summaries, relevant long-term memory, and source tracking
- Independent Redis-backed memory worker
- Deterministic rules plus model-judge regression evaluations
- Token usage, latency, errors, idempotency, cancellation, locking, and daily limits
- Local development and complete Docker deployment modes
- Tavern-style persistent stories with long-form summaries and keyword lorebooks
- Story generation run tracking, rollback, failure recovery, rate limits, locking, cancellation, and admin quality metrics
- Selected-excerpt story illustrations with local persistence and image CRUD
- Model-generated online visual-reference search, exact character/work matching, vision verification, and original-work-first editing for non-original characters
- Per-story character appearance anchors that preserve immutable identity traits while allowing plot-driven clothing changes
- Image-to-text workspace with OpenAI-compatible and native Qwen/DashScope formats, forwarding only the original image and user prompt
- Unified safe provider errors for text, image, and vision calls, plus retrying image deletion
- Multi-character stories with participant CRUD, optional per-character text models, automatic director mode, and manual speaker selection
- Bounded multi-Agent story pipeline: director, up to four character proposals, continuity review, narrator synthesis, evaluation, and memory projection
- Source-traceable story facts, per-character knowledge states, relationship state, and automatic cleanup after turn edits, deletion, or rollback

## Backup and restore

```powershell
.\tools\backup.ps1
.\tools\restore.ps1 -BackupFile .\backups\anime-agent-YYYYMMDD-HHMMSS.dump
```

Restore requires typing `RESTORE`. Keep `.env` with the backup: losing `MODEL_CONFIG_ENCRYPTION_KEY` makes stored model API keys unreadable.

See [docs/P3_1_P6_IMPLEMENTATION.md](docs/P3_1_P6_IMPLEMENTATION.md) for the P3.1-P6 Agent pipeline, [docs/P7_IMPLEMENTATION.md](docs/P7_IMPLEMENTATION.md) for story reliability and multimodal features, and [docs/P8_P9_IMPLEMENTATION.md](docs/P8_P9_IMPLEMENTATION.md) for multi-Agent stories and fact memory.
