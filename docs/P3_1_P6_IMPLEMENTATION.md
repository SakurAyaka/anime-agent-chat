# P3.1-P6 implementation

## P3.1: typed characters

Characters have `ORIGINAL` or `NON_ORIGINAL` type. Existing rows migrate to `ORIGINAL`. Non-original characters add source title, source type, canon name, timeline, canon boundary, relationships, and adaptation notes. The information is compiled into every immutable runtime manifest.

## P4: conversation and Agent Skills

A conversation pins a character version and model configuration so later character edits do not silently change old sessions. Every message, generation run, prompt snapshot, Skill trace, token count, latency, status, and error is persisted.

### Processing steps

```text
1. context-retrieval@1.0.0      deterministic database and memory retrieval
2. intent-analysis@1.0.0        structured model JSON
3. character-response@1.0.0     model SSE stream
4. consistency-evaluation@1.0.0 structured model JSON
5. memory-extraction@1.0.0      deterministic asynchronous worker
```

This is a bounded structured pipeline, not an open-ended ReAct loop. Ordinary character chat does not need arbitrary tool selection. Hidden chain-of-thought is neither requested nor stored. Auditable traces contain only structured intent labels, selected context IDs, final response, evaluation scores, usage, and errors.

If future Skills require tools, a bounded ReAct executor may be added with an allowlist, maximum steps, timeout, and per-tool audit records.

### Streaming and reliability

- Browser receives `meta`, `chunk`, `evaluation`, `done`, or `error` SSE events.
- Redis permits only one active generation per conversation.
- A client UUID makes user message submission idempotent.
- Stop generation writes a short-lived cancellation flag.
- Failed or cancelled outputs remain traceable without being marked complete.

## P5: context and memory

Context priority is:

```text
system rules > user additions > pinned character version > summary > relevant memories > recent messages > current input
```

A character budget prevents unlimited prompt growth. Each run stores the exact manifest, memory IDs, recent message IDs, budget, and used character count.

Memories have FACT, PREFERENCE, RELATIONSHIP, or EVENT type, confidence, source message, keywords, status, and pin priority. Users can list, add, edit, pin, and soft-delete memories. The worker asynchronously extracts conservative candidates from explicit user statements; stopping the worker does not stop chat.

## P6: evaluation and operations

Evaluation cases contain an input, required phrases, forbidden phrases, and expected behavior. A run combines deterministic rule scoring (40%) with the consistency Judge Skill (60%). Results store response, dimensions, violations, latency, and tokens.

Operational controls include per-minute rate limits, per-conversation locks, daily token budgets, model timeouts, prompt/Skill versions, masked encrypted API keys, database backup/restore, health checks, and Docker profiles.

## Main endpoints

```text
GET    /api/v1/agent-skills

GET    /api/v1/conversations
POST   /api/v1/conversations
GET    /api/v1/conversations/:id
PATCH  /api/v1/conversations/:id
POST   /api/v1/conversations/:id/messages
POST   /api/v1/conversations/:id/cancel

GET    /api/v1/memories
POST   /api/v1/memories
PATCH  /api/v1/memories/:id
DELETE /api/v1/memories/:id

GET    /api/v1/evaluations/cases
POST   /api/v1/evaluations/cases
POST   /api/v1/evaluations/cases/:id/run
GET    /api/v1/evaluations/usage
```

## Current limits

- The OpenAI-compatible interface must support `/chat/completions`; provider-specific APIs need adapters.
- Memory retrieval uses deterministic keyword relevance for predictable self-hosted operation. A vector adapter can be added later without changing the memory ownership model.
- Evaluation is quality evidence, not an automatic truth guarantee.
- High-quality auto-repair is intentionally not enabled; the evaluator records results without causing unbounded extra calls.
