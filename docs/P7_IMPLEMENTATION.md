# P7.1 story reliability and long-form context

## Scope

P7.1 strengthens the existing single-character story workshop. Image generation, image-to-story, and multi-character virtual worlds remain P7.2, P7.3, and P8 work.

## Long-form context

- `story-summary@1.0.0` compresses older turns after the story grows beyond the recent-turn window.
- The summary preserves character development, relationships, causal events, items, locations, timeline facts, and unresolved threads.
- Editing, deleting, or rolling back a turn invalidates the summary so it is rebuilt from the remaining canonical story.
- Context construction has a configurable `STORY_CONTEXT_CHAR_BUDGET` (default 36,000 characters) and records selected summary, lore entry IDs, recent turn IDs, and used characters.

## Lorebook

Each story owns CRUD-managed lore entries with a name, content, keywords, enabled state, and priority.

- Entries without keywords are always injected.
- Entries with keywords are injected only when the premise, current instruction, or recent story matches.
- The lorebook is always the highest-priority fact layer, including entries added after a story has started. Conflicts are resolved in the order lorebook, character manifest, premise, summary, then recent turns.
- Higher-priority entries are selected first within the lorebook under a 10,000-character lore budget; equally ranked entries prefer the most recently updated.

## Reliable generation

Every request creates a `StoryGenerationRun` with status, context snapshot, plan, evaluation, token usage, latency, and error code.

- Redis rate limiting: 20 story requests per user per minute.
- Per-story Redis lock prevents concurrent generation.
- Existing instance daily token limits apply to story generation.
- `clientRequestId` prevents duplicate submission.
- Cancellation is checked during streaming.
- A failed new generation removes its newly-created director instruction; regeneration failures preserve the previous narrator passage.

## Editing and rollback

- A turn can be edited or deleted.
- Rollback keeps the selected turn and permanently deletes every later turn.
- Summary state is invalidated after canonical story changes.

## Administration

`GET /api/v1/evaluations/stories` is admin-only and reports 30-day run totals plus average overall, persona consistency, plot logic, continuity, and prose-quality scores.

## Verification

P7.1 is covered by TypeScript checks, lint, unit tests, an integration test using an isolated PostgreSQL database and Redis database, and the production build.

# P7.2 story illustrations and explicit model purposes

## Model configuration

Every model configuration has one required purpose:

- TEXT: OpenAI-compatible /chat/completions for chat, stories, summaries, and evaluations.
- IMAGE: OpenAI-compatible /images/generations and /images/edits for story illustrations.

There is no default model. Conversation, story, evaluation, and story-image requests must send a model configuration ID. The API rejects a configuration whose purpose does not match the operation. Saving a configuration never sends a verification request.

Existing configurations are migrated to TEXT because all pre-P7.2 configurations were used for text generation.

## Story image Skill

story-image-prompt@1.0.0 deterministically compiles the selected story excerpt, story setting, character manifest, and optional composition instruction. Its hard constraints preserve species, race, anatomy, age impression, appearance, clothing, signature items, and canonical visual logic.

For original characters the image model uses /images/generations.

For non-original characters the pipeline searches the web automatically; the user never supplies or searches for references:

1. `character-image-search-query@1.0.0` uses the story TEXT model to generate queries that must contain the exact character name and exact source work.
2. Search the optional configured image-search service and Bing Images. Candidates that do not contain both identities, or that indicate fan art, cosplay, or wallpaper, are rejected before any vision call.
3. Require public HTTPS image URLs, reject private DNS addresses, and validate every redirect.
4. `character-reference-verification@1.0.0` sends the candidate to the story vision-capable TEXT model. Only a match with at least 0.75 confidence and extracted visual traits can be cached. Old unverified cache rows are never reused.
5. The verified original-work appearance has absolute priority over scene, style, composition, and supplemental instructions. If no candidate passes, the image model creates the initial appearance from the character manifest, background, and source work instead of using an uncertain picture.
6. Qwen native editing accepts up to three automatically selected references. Prompt extension is disabled for tighter identity control; OpenAI-compatible editing uses the highest-priority reference.

Every story participant owns a `StoryCharacterAppearance` record. The first accepted image establishes a story-line anchor. Later images automatically reuse the verified original-work reference first and the story anchor second. Face, facial features, hair structure/color, eye color, skin, species/race, anatomy, fixed accessories, and signature items remain immutable. Clothing and temporary accessories may change only when the selected story text explicitly changes them. Deleting an anchor image sets the database reference to null and removes the image file; immutable text traits remain so no deleted image is retained or reused.

`character-appearance-key-points@1.0.0` extracts character-only facts from the manifest, source work, background, and reference source, then injects those facts into the provider prompt. A reference image is never treated as the target scene: only facial features, hair, eyes, skin, species/race, anatomy, clothing, and signature items are retained; background, pose, action, lighting, camera, composition, and plot are discarded.

The reference image and character manifest jointly constrain species, race, anatomy, appearance, clothing, and signature traits.

## Configuration

    # Optional SearXNG-compatible endpoint. Bing Images remains a secondary search source.
    CHARACTER_IMAGE_SEARCH_API_URL=

    # Local development output directory. Docker overrides this with /app/data/images.
    IMAGE_STORAGE_DIR=./data/images

The configured search endpoint should accept q, format=json, and categories=images, returning results with a page URL plus img_src, image, or thumbnail_src.

## Persistence and API

Image metadata is stored in PostgreSQL. Binary files are stored on disk and in Docker use the named image_data volume.

- POST /api/v1/stories/:id/images
- GET /api/v1/stories/:id/images/:imageId/content
- DELETE /api/v1/stories/:id/images/:imageId

Deleting an image removes its `StoryImage` row, stored binary, prompt/reference metadata, and any defensive `AgentMemory` record containing its ID, file name, or reference URL. Deleting a story applies the same cleanup to all of its images before cascade deletion. Generated story images are never queued into long-term memory.

# P7.3 image to text

The `/vision` workspace accepts one PNG, JPEG, WebP, or GIF image up to 10 MB, a user prompt, and an explicitly selected active TEXT model configuration. The selected model can use either OpenAI-compatible multimodal Chat Completions or the native Qwen/DashScope multimodal-generation protocol. The API detects the protocol from the Base URL.

`image-to-text-pass-through@1.0.0` is a deterministic pass-through Skill. It returns the exact user prompt and does not add role settings, story context, memory, online research, style instructions, evaluation criteria, or other content constraints. The API sends one user message containing the original prompt text and the original image bytes encoded as a data URL. OpenAI format uses text plus image_url; native Qwen format uses image plus text under input.messages.

- POST `/api/v1/vision/describe` as multipart form data
- Fields: `modelConfigId`, `prompt`, and `image`
- The response contains model text, model identity, latency, token usage, and Skill version
- Images are processed in memory and are not persisted
- Calls are recorded as TEXT model usage

# P7.4 provider reliability

Text, image, and vision providers now map upstream authentication, quota, rate-limit, endpoint, model, content-policy, timeout, empty-response, and server failures to stable Chinese API errors without exposing API keys or raw provider payloads. An application-wide exception filter gives unknown failures a consistent response and server-side log correlation.

Stored image deletion retries three times. Database/image metadata is deleted in one controlled flow; a permanent storage failure is surfaced instead of silently leaving an inconsistent record.
