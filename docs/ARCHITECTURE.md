# Architecture baseline

The system is a TypeScript modular monolith with an independent asynchronous worker.

- `apps/web`: Next.js user interface
- `apps/api`: NestJS business API and Agent orchestrator
- `apps/worker`: Redis-backed memory extraction worker
- `packages/api-contracts`: shared Zod runtime schemas and TypeScript contracts
- PostgreSQL: durable source of truth
- Redis: rate limits, generation locks, cancellation flags, and memory queues

## Implemented phases

- P1: instance bootstrap, multi-user username/password authentication, registration policy
- P2: encrypted per-user OpenAI-compatible model configuration
- P3: drafts, immutable character versions, deterministic persona manifests
- P3.1: original and non-original character types with source-specific context
- P4: persistent conversations, SSE streaming, three model Agent Skills, traces and usage
- P5: layered context, summaries, long-term memory retrieval and independent worker
- P6: mixed deterministic/model evaluation, governance, backup and full Docker deployment

## Dependency direction

```text
web -> HTTP/SSE -> api -> PostgreSQL
                         -> Redis -> worker -> PostgreSQL
                         -> user configured model API
```

The API owns authorization and orchestration. The worker never serves user requests and only consumes validated queue payloads. PostgreSQL remains authoritative; Redis may be cleared without losing accounts, characters, conversations, or accepted memories.
