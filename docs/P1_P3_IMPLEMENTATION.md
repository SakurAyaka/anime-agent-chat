# P1-P3 implementation baseline

## P1: self-hosted multi-user instance

- The first account is created through `POST /api/v1/instance/bootstrap` and becomes `ADMIN`.
- Later users register with username and password through `POST /api/v1/auth/register`.
- Passwords use Argon2id. Access and rotating refresh tokens are stored in HttpOnly cookies.
- Registration policy and user limit are instance settings.
- Administrators can list, disable, and reset user passwords.
- Every owned query includes `ownerId`; integration tests verify cross-user character access returns 404.

## P2: model configuration

- Every user owns independent OpenAI-compatible model configurations.
- API keys use AES-256-GCM encryption and are never returned by read endpoints.
- Create and update operations verify the provider before saving.
- Verification usage, latency, and failures have dedicated data structures.

## P3: original characters

- Users can save progressive drafts or directly create a validated original character.
- Finalization creates immutable character version 1.
- Later edits append a new version rather than modifying history.
- Every version stores the complete profile and a deterministic runtime manifest.

## Local environment

Use a real local `.env` based on `.env.example`. Never commit it. The encryption key must remain stable; losing it makes existing model API keys undecryptable.

## Main endpoints

```text
GET    /api/v1/instance/status
POST   /api/v1/instance/bootstrap
PATCH  /api/v1/instance/settings

POST   /api/v1/auth/register
POST   /api/v1/auth/login
POST   /api/v1/auth/refresh
POST   /api/v1/auth/logout
GET    /api/v1/auth/me
PATCH  /api/v1/auth/password

GET    /api/v1/model-configs
POST   /api/v1/model-configs
PATCH  /api/v1/model-configs/:id
POST   /api/v1/model-configs/:id/verify
PATCH  /api/v1/model-configs/:id/disable
DELETE /api/v1/model-configs/:id

GET    /api/v1/characters
POST   /api/v1/characters
GET    /api/v1/characters/:id
POST   /api/v1/characters/:id/versions
PATCH  /api/v1/characters/:id/archive

GET    /api/v1/character-drafts
POST   /api/v1/character-drafts
PATCH  /api/v1/character-drafts/:id
POST   /api/v1/character-drafts/:id/finalize
```
