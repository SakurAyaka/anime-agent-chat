-- CreateEnum
CREATE TYPE "StoryParticipantRole" AS ENUM ('PRIMARY', 'SUPPORTING', 'NARRATOR');

-- CreateEnum
CREATE TYPE "StoryParticipantStatus" AS ENUM ('ACTIVE', 'PAUSED', 'LEFT');

-- CreateEnum
CREATE TYPE "StoryAgentStepKind" AS ENUM ('CONTEXT', 'DIRECTOR', 'CHARACTER', 'CONTINUITY', 'NARRATOR', 'EVALUATION', 'MEMORY');

-- CreateEnum
CREATE TYPE "StoryFactScope" AS ENUM ('GLOBAL', 'PARTICIPANT', 'SCENE');

-- CreateEnum
CREATE TYPE "StoryFactStatus" AS ENUM ('ACTIVE', 'SUPERSEDED', 'INVALIDATED');

-- CreateEnum
CREATE TYPE "CharacterKnowledgeState" AS ENUM ('KNOWN', 'SUSPECTED', 'FALSE_BELIEF');

-- AlterEnum
ALTER TYPE "StoryTurnRole" ADD VALUE 'CHARACTER';

-- AlterTable
ALTER TABLE "AgentMemory" ADD COLUMN     "invalidatedAt" TIMESTAMP(3),
ADD COLUMN     "sourceStoryFactId" TEXT,
ADD COLUMN     "sourceStoryTurnId" TEXT,
ADD COLUMN     "storyId" TEXT;

-- AlterTable
ALTER TABLE "StoryTurn" ADD COLUMN     "speakerParticipantId" TEXT;

-- CreateTable
CREATE TABLE "StoryParticipant" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "storyId" TEXT NOT NULL,
    "characterId" TEXT NOT NULL,
    "characterVersionId" TEXT NOT NULL,
    "modelConfigId" TEXT,
    "role" "StoryParticipantRole" NOT NULL DEFAULT 'SUPPORTING',
    "status" "StoryParticipantStatus" NOT NULL DEFAULT 'ACTIVE',
    "displayOrder" INTEGER NOT NULL DEFAULT 0,
    "knowledgePolicy" JSONB NOT NULL DEFAULT '{}',
    "runtimeState" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StoryParticipant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StoryAgentStep" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "participantId" TEXT,
    "stepIndex" INTEGER NOT NULL,
    "kind" "StoryAgentStepKind" NOT NULL,
    "skillId" TEXT NOT NULL,
    "skillVersion" TEXT NOT NULL,
    "status" "GenerationStatus" NOT NULL DEFAULT 'RUNNING',
    "inputSnapshot" JSONB NOT NULL DEFAULT '{}',
    "outputSnapshot" JSONB NOT NULL DEFAULT '{}',
    "inputTokens" INTEGER NOT NULL DEFAULT 0,
    "outputTokens" INTEGER NOT NULL DEFAULT 0,
    "latencyMs" INTEGER NOT NULL DEFAULT 0,
    "errorCode" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "StoryAgentStep_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StoryFact" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "storyId" TEXT NOT NULL,
    "participantId" TEXT,
    "scope" "StoryFactScope" NOT NULL DEFAULT 'GLOBAL',
    "subject" TEXT NOT NULL,
    "predicate" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "attributes" JSONB NOT NULL DEFAULT '{}',
    "status" "StoryFactStatus" NOT NULL DEFAULT 'ACTIVE',
    "confidence" DOUBLE PRECISION NOT NULL DEFAULT 1,
    "manual" BOOLEAN NOT NULL DEFAULT false,
    "sourceTurnId" TEXT,
    "sourceLoreEntryId" TEXT,
    "supersededById" TEXT,
    "invalidatedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StoryFact_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StoryParticipantKnowledge" (
    "id" TEXT NOT NULL,
    "participantId" TEXT NOT NULL,
    "factId" TEXT NOT NULL,
    "state" "CharacterKnowledgeState" NOT NULL DEFAULT 'KNOWN',
    "learnedTurnId" TEXT,
    "confidence" DOUBLE PRECISION NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StoryParticipantKnowledge_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StoryRelationship" (
    "id" TEXT NOT NULL,
    "storyId" TEXT NOT NULL,
    "fromParticipantId" TEXT NOT NULL,
    "toParticipantId" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "state" JSONB NOT NULL DEFAULT '{}',
    "sourceTurnId" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StoryRelationship_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "StoryParticipant_ownerId_status_idx" ON "StoryParticipant"("ownerId", "status");

-- CreateIndex
CREATE INDEX "StoryParticipant_storyId_status_displayOrder_idx" ON "StoryParticipant"("storyId", "status", "displayOrder");

-- CreateIndex
CREATE UNIQUE INDEX "StoryParticipant_storyId_characterId_key" ON "StoryParticipant"("storyId", "characterId");

-- CreateIndex
CREATE INDEX "StoryAgentStep_runId_kind_idx" ON "StoryAgentStep"("runId", "kind");

-- CreateIndex
CREATE INDEX "StoryAgentStep_participantId_startedAt_idx" ON "StoryAgentStep"("participantId", "startedAt");

-- CreateIndex
CREATE UNIQUE INDEX "StoryAgentStep_runId_stepIndex_key" ON "StoryAgentStep"("runId", "stepIndex");

-- CreateIndex
CREATE INDEX "StoryFact_storyId_status_scope_idx" ON "StoryFact"("storyId", "status", "scope");

-- CreateIndex
CREATE INDEX "StoryFact_participantId_status_idx" ON "StoryFact"("participantId", "status");

-- CreateIndex
CREATE INDEX "StoryFact_sourceTurnId_idx" ON "StoryFact"("sourceTurnId");

-- CreateIndex
CREATE INDEX "StoryParticipantKnowledge_participantId_state_idx" ON "StoryParticipantKnowledge"("participantId", "state");

-- CreateIndex
CREATE UNIQUE INDEX "StoryParticipantKnowledge_participantId_factId_key" ON "StoryParticipantKnowledge"("participantId", "factId");

-- CreateIndex
CREATE INDEX "StoryRelationship_storyId_active_idx" ON "StoryRelationship"("storyId", "active");

-- CreateIndex
CREATE UNIQUE INDEX "StoryRelationship_storyId_fromParticipantId_toParticipantId_key" ON "StoryRelationship"("storyId", "fromParticipantId", "toParticipantId", "label");

-- CreateIndex
CREATE INDEX "AgentMemory_storyId_status_idx" ON "AgentMemory"("storyId", "status");

-- CreateIndex
CREATE INDEX "AgentMemory_sourceStoryTurnId_idx" ON "AgentMemory"("sourceStoryTurnId");

-- AddForeignKey
ALTER TABLE "StoryTurn" ADD CONSTRAINT "StoryTurn_speakerParticipantId_fkey" FOREIGN KEY ("speakerParticipantId") REFERENCES "StoryParticipant"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoryParticipant" ADD CONSTRAINT "StoryParticipant_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoryParticipant" ADD CONSTRAINT "StoryParticipant_storyId_fkey" FOREIGN KEY ("storyId") REFERENCES "Story"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoryParticipant" ADD CONSTRAINT "StoryParticipant_characterId_fkey" FOREIGN KEY ("characterId") REFERENCES "Character"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoryParticipant" ADD CONSTRAINT "StoryParticipant_characterVersionId_fkey" FOREIGN KEY ("characterVersionId") REFERENCES "CharacterVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoryParticipant" ADD CONSTRAINT "StoryParticipant_modelConfigId_fkey" FOREIGN KEY ("modelConfigId") REFERENCES "ModelConfig"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoryAgentStep" ADD CONSTRAINT "StoryAgentStep_runId_fkey" FOREIGN KEY ("runId") REFERENCES "StoryGenerationRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoryAgentStep" ADD CONSTRAINT "StoryAgentStep_participantId_fkey" FOREIGN KEY ("participantId") REFERENCES "StoryParticipant"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoryFact" ADD CONSTRAINT "StoryFact_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoryFact" ADD CONSTRAINT "StoryFact_storyId_fkey" FOREIGN KEY ("storyId") REFERENCES "Story"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoryFact" ADD CONSTRAINT "StoryFact_participantId_fkey" FOREIGN KEY ("participantId") REFERENCES "StoryParticipant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoryFact" ADD CONSTRAINT "StoryFact_sourceTurnId_fkey" FOREIGN KEY ("sourceTurnId") REFERENCES "StoryTurn"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoryFact" ADD CONSTRAINT "StoryFact_sourceLoreEntryId_fkey" FOREIGN KEY ("sourceLoreEntryId") REFERENCES "StoryLoreEntry"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoryFact" ADD CONSTRAINT "StoryFact_supersededById_fkey" FOREIGN KEY ("supersededById") REFERENCES "StoryFact"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoryParticipantKnowledge" ADD CONSTRAINT "StoryParticipantKnowledge_participantId_fkey" FOREIGN KEY ("participantId") REFERENCES "StoryParticipant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoryParticipantKnowledge" ADD CONSTRAINT "StoryParticipantKnowledge_factId_fkey" FOREIGN KEY ("factId") REFERENCES "StoryFact"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoryParticipantKnowledge" ADD CONSTRAINT "StoryParticipantKnowledge_learnedTurnId_fkey" FOREIGN KEY ("learnedTurnId") REFERENCES "StoryTurn"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoryRelationship" ADD CONSTRAINT "StoryRelationship_storyId_fkey" FOREIGN KEY ("storyId") REFERENCES "Story"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoryRelationship" ADD CONSTRAINT "StoryRelationship_fromParticipantId_fkey" FOREIGN KEY ("fromParticipantId") REFERENCES "StoryParticipant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoryRelationship" ADD CONSTRAINT "StoryRelationship_toParticipantId_fkey" FOREIGN KEY ("toParticipantId") REFERENCES "StoryParticipant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoryRelationship" ADD CONSTRAINT "StoryRelationship_sourceTurnId_fkey" FOREIGN KEY ("sourceTurnId") REFERENCES "StoryTurn"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgentMemory" ADD CONSTRAINT "AgentMemory_storyId_fkey" FOREIGN KEY ("storyId") REFERENCES "Story"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgentMemory" ADD CONSTRAINT "AgentMemory_sourceStoryTurnId_fkey" FOREIGN KEY ("sourceStoryTurnId") REFERENCES "StoryTurn"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgentMemory" ADD CONSTRAINT "AgentMemory_sourceStoryFactId_fkey" FOREIGN KEY ("sourceStoryFactId") REFERENCES "StoryFact"("id") ON DELETE CASCADE ON UPDATE CASCADE;
-- Backfill every existing single-character story as one primary participant.
INSERT INTO "StoryParticipant" (
  "id",
  "ownerId",
  "storyId",
  "characterId",
  "characterVersionId",
  "modelConfigId",
  "role",
  "status",
  "displayOrder",
  "knowledgePolicy",
  "runtimeState",
  "createdAt",
  "updatedAt"
)
SELECT
  'legacy_' || md5(story."id"),
  story."ownerId",
  story."id",
  story."characterId",
  story."characterVersionId",
  story."modelConfigId",
  'PRIMARY'::"StoryParticipantRole",
  'ACTIVE'::"StoryParticipantStatus",
  0,
  '{}'::jsonb,
  '{}'::jsonb,
  story."createdAt",
  CURRENT_TIMESTAMP
FROM "Story" AS story
ON CONFLICT ("storyId", "characterId") DO NOTHING;
