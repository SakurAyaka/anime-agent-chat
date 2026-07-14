# P8 multi-character stories

## Participants

A story owns one to eight `StoryParticipant` records. Exactly one is primary; others are supporting. Each participant pins a character version, can optionally select a dedicated TEXT model, has ACTIVE/PAUSED/LEFT status, ordering, runtime state, and a knowledge policy. Existing single-character stories are migrated to one primary participant.

The web application supports multi-select creation, adding/removing existing characters, switching the primary character, pausing/resuming participation, automatic director mode, and manual per-turn speaker selection.

## Bounded Agent pipeline

Each multi-character generation is deliberately bounded and does not expose chain-of-thought:

1. `multi-agent-director@1.0.0` selects at most four ACTIVE participants and emits a JSON scene plan.
2. `character-proposal@1.0.0` runs once for each selected participant using that character manifest and only the facts that character may know.
3. `multi-agent-continuity@1.0.0` checks lorebook conflicts, timeline, location, item state, incompatible actions, and knowledge leakage.
4. `narrator-synthesis@1.0.0` streams one coherent passage using proposals plus required repairs.
5. `story-evaluation@1.0.0` scores the accepted passage.
6. `story-fact-projection@1.0.0` extracts only durable facts and relationship changes grounded in the accepted passage.

`StoryAgentStep` persists stage, Skill/version, participant, sanitized structured input/output, tokens, latency, status, and error. If fact projection fails, the accepted story remains available and the failed MEMORY step is auditable.

# P9 fact and knowledge memory

## Canonical layers

Story context priority is:

1. WORLD_BOOK
2. CHARACTER_MANIFEST
3. STORY_FACTS
4. STORY_PREMISE
5. STORY_SUMMARY
6. RECENT_TURNS

A lore entry added mid-story therefore remains the highest-priority layer on every later retrieval. Active facts are selected into a bounded factbook and their IDs are recorded in the generation context snapshot.

## Data model

- `StoryFact` stores global, participant, or scene facts with confidence, provenance turn/lore, manual status, supersession, and invalidation.
- `StoryParticipantKnowledge` stores KNOWN, SUSPECTED, or FALSE_BELIEF per participant and fact.
- `StoryRelationship` stores directional relationship labels and JSON state with source-turn provenance.
- `AgentMemory` can reference a story, source turn, or source fact and has an explicit invalidation timestamp.

The fact projector extracts locations, item/state changes, promises, relationships, and event outcomes from accepted story text. It must not invent facts absent from the text.

## Invalidation and deletion

Editing a story turn deletes automatically derived facts, relationships, and memories sourced from that turn before replacing the text. Deleting or rolling back turns cascades facts/memories and explicitly removes derived relationships. Deleted/invalidated memories are excluded from all normal and admin retrieval. Deleting images removes image metadata, files, reference markers, and defensive memories.

## Verification

The isolated P1-P9 integration test covers two-character creation, automatic and manual orchestration, persisted Agent stages, fact projection, relationship projection, participant status changes, fact CRUD, knowledge assignment, lorebook priority, turn edit/rollback, image deletion, tenant isolation, and legacy single-character compatibility. Local test files remain excluded from Git by repository policy.
