-- AlterTable
ALTER TABLE "Story" ADD COLUMN     "summary" TEXT,
ADD COLUMN     "summaryTurnCount" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "StoryLoreEntry" (
    "id" TEXT NOT NULL,
    "storyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "keywords" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "priority" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StoryLoreEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StoryGenerationRun" (
    "id" TEXT NOT NULL,
    "storyId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "modelConfigId" TEXT NOT NULL,
    "clientRequestId" TEXT,
    "inputTurnId" TEXT,
    "outputTurnId" TEXT,
    "instruction" TEXT NOT NULL,
    "status" "GenerationStatus" NOT NULL DEFAULT 'RUNNING',
    "contextSnapshot" JSONB NOT NULL DEFAULT '{}',
    "plan" JSONB NOT NULL DEFAULT '{}',
    "evaluation" JSONB NOT NULL DEFAULT '{}',
    "inputTokens" INTEGER NOT NULL DEFAULT 0,
    "outputTokens" INTEGER NOT NULL DEFAULT 0,
    "latencyMs" INTEGER NOT NULL DEFAULT 0,
    "errorCode" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "StoryGenerationRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "StoryLoreEntry_storyId_enabled_priority_idx" ON "StoryLoreEntry"("storyId", "enabled", "priority");

-- CreateIndex
CREATE INDEX "StoryGenerationRun_storyId_startedAt_idx" ON "StoryGenerationRun"("storyId", "startedAt");

-- CreateIndex
CREATE INDEX "StoryGenerationRun_ownerId_startedAt_idx" ON "StoryGenerationRun"("ownerId", "startedAt");

-- CreateIndex
CREATE UNIQUE INDEX "StoryGenerationRun_storyId_clientRequestId_key" ON "StoryGenerationRun"("storyId", "clientRequestId");

-- AddForeignKey
ALTER TABLE "StoryLoreEntry" ADD CONSTRAINT "StoryLoreEntry_storyId_fkey" FOREIGN KEY ("storyId") REFERENCES "Story"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoryGenerationRun" ADD CONSTRAINT "StoryGenerationRun_storyId_fkey" FOREIGN KEY ("storyId") REFERENCES "Story"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoryGenerationRun" ADD CONSTRAINT "StoryGenerationRun_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoryGenerationRun" ADD CONSTRAINT "StoryGenerationRun_modelConfigId_fkey" FOREIGN KEY ("modelConfigId") REFERENCES "ModelConfig"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
