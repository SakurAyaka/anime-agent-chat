-- CreateEnum
CREATE TYPE "StoryKind" AS ENUM ('STORY', 'GROUP_CHAT');

-- CreateEnum
CREATE TYPE "SpeakerPolicy" AS ENUM ('USER_SELECTED', 'ROUTER_SELECTED', 'ROUND_ROBIN');

-- CreateEnum
CREATE TYPE "StoryChapterStatus" AS ENUM ('ACTIVE', 'COMPLETED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "StorySceneStatus" AS ENUM ('ACTIVE', 'COMPLETED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "StoryPlotThreadStatus" AS ENUM ('OPEN', 'PAUSED', 'RESOLVED', 'ABANDONED');

-- CreateEnum
CREATE TYPE "ImageTaskStatus" AS ENUM ('PENDING', 'RUNNING', 'SUCCEEDED', 'FAILED', 'CANCELLED');

-- AlterEnum
ALTER TYPE "StoryAgentStepKind" ADD VALUE 'REPAIR';

-- AlterTable
ALTER TABLE "Story"
ADD COLUMN "kind" "StoryKind" NOT NULL DEFAULT 'STORY',
ADD COLUMN "speakerPolicy" "SpeakerPolicy" NOT NULL DEFAULT 'ROUTER_SELECTED',
ADD COLUMN "roundRobinCursor" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "parentStoryId" TEXT,
ADD COLUMN "branchPointTurnId" TEXT,
ADD COLUMN "branchLabel" TEXT;

-- AlterTable
ALTER TABLE "StoryTurn"
ADD COLUMN "chapterId" TEXT,
ADD COLUMN "sceneId" TEXT;

-- CreateTable
CREATE TABLE "StoryChapter" (
    "id" TEXT NOT NULL,
    "storyId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "summary" TEXT,
    "order" INTEGER NOT NULL,
    "status" "StoryChapterStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "StoryChapter_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StoryScene" (
    "id" TEXT NOT NULL,
    "storyId" TEXT NOT NULL,
    "chapterId" TEXT,
    "title" TEXT NOT NULL,
    "location" TEXT,
    "timeLabel" TEXT,
    "participants" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "state" JSONB NOT NULL DEFAULT '{}',
    "order" INTEGER NOT NULL,
    "status" "StorySceneStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "StoryScene_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StoryPlotThread" (
    "id" TEXT NOT NULL,
    "storyId" TEXT NOT NULL,
    "sceneId" TEXT,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "status" "StoryPlotThreadStatus" NOT NULL DEFAULT 'OPEN',
    "priority" INTEGER NOT NULL DEFAULT 0,
    "resolution" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "StoryPlotThread_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StoryStateSnapshot" (
    "id" TEXT NOT NULL,
    "storyId" TEXT NOT NULL,
    "sourceTurnId" TEXT,
    "name" TEXT NOT NULL,
    "state" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "StoryStateSnapshot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ImageTask" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "storyId" TEXT NOT NULL,
    "turnId" TEXT,
    "modelConfigId" TEXT NOT NULL,
    "resultImageId" TEXT,
    "status" "ImageTaskStatus" NOT NULL DEFAULT 'PENDING',
    "input" JSONB NOT NULL,
    "attempt" INTEGER NOT NULL DEFAULT 0,
    "maxAttempts" INTEGER NOT NULL DEFAULT 3,
    "progress" INTEGER NOT NULL DEFAULT 0,
    "errorCode" TEXT,
    "errorMessage" TEXT,
    "cancelRequestedAt" TIMESTAMP(3),
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ImageTask_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Story_ownerId_kind_status_updatedAt_idx" ON "Story"("ownerId", "kind", "status", "updatedAt");
CREATE INDEX "Story_parentStoryId_createdAt_idx" ON "Story"("parentStoryId", "createdAt");
CREATE INDEX "StoryTurn_chapterId_createdAt_idx" ON "StoryTurn"("chapterId", "createdAt");
CREATE INDEX "StoryTurn_sceneId_createdAt_idx" ON "StoryTurn"("sceneId", "createdAt");
CREATE UNIQUE INDEX "StoryChapter_storyId_order_key" ON "StoryChapter"("storyId", "order");
CREATE INDEX "StoryChapter_storyId_status_order_idx" ON "StoryChapter"("storyId", "status", "order");
CREATE UNIQUE INDEX "StoryScene_storyId_order_key" ON "StoryScene"("storyId", "order");
CREATE INDEX "StoryScene_storyId_status_order_idx" ON "StoryScene"("storyId", "status", "order");
CREATE INDEX "StoryScene_chapterId_order_idx" ON "StoryScene"("chapterId", "order");
CREATE INDEX "StoryPlotThread_storyId_status_priority_idx" ON "StoryPlotThread"("storyId", "status", "priority");
CREATE INDEX "StoryPlotThread_sceneId_status_idx" ON "StoryPlotThread"("sceneId", "status");
CREATE INDEX "StoryStateSnapshot_storyId_createdAt_idx" ON "StoryStateSnapshot"("storyId", "createdAt");
CREATE INDEX "StoryStateSnapshot_sourceTurnId_idx" ON "StoryStateSnapshot"("sourceTurnId");
CREATE UNIQUE INDEX "ImageTask_resultImageId_key" ON "ImageTask"("resultImageId");
CREATE INDEX "ImageTask_ownerId_status_createdAt_idx" ON "ImageTask"("ownerId", "status", "createdAt");
CREATE INDEX "ImageTask_storyId_status_createdAt_idx" ON "ImageTask"("storyId", "status", "createdAt");

-- AddForeignKey
ALTER TABLE "Story" ADD CONSTRAINT "Story_parentStoryId_fkey" FOREIGN KEY ("parentStoryId") REFERENCES "Story"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Story" ADD CONSTRAINT "Story_branchPointTurnId_fkey" FOREIGN KEY ("branchPointTurnId") REFERENCES "StoryTurn"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "StoryTurn" ADD CONSTRAINT "StoryTurn_chapterId_fkey" FOREIGN KEY ("chapterId") REFERENCES "StoryChapter"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "StoryTurn" ADD CONSTRAINT "StoryTurn_sceneId_fkey" FOREIGN KEY ("sceneId") REFERENCES "StoryScene"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "StoryChapter" ADD CONSTRAINT "StoryChapter_storyId_fkey" FOREIGN KEY ("storyId") REFERENCES "Story"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "StoryScene" ADD CONSTRAINT "StoryScene_storyId_fkey" FOREIGN KEY ("storyId") REFERENCES "Story"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "StoryScene" ADD CONSTRAINT "StoryScene_chapterId_fkey" FOREIGN KEY ("chapterId") REFERENCES "StoryChapter"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "StoryPlotThread" ADD CONSTRAINT "StoryPlotThread_storyId_fkey" FOREIGN KEY ("storyId") REFERENCES "Story"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "StoryPlotThread" ADD CONSTRAINT "StoryPlotThread_sceneId_fkey" FOREIGN KEY ("sceneId") REFERENCES "StoryScene"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "StoryStateSnapshot" ADD CONSTRAINT "StoryStateSnapshot_storyId_fkey" FOREIGN KEY ("storyId") REFERENCES "Story"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "StoryStateSnapshot" ADD CONSTRAINT "StoryStateSnapshot_sourceTurnId_fkey" FOREIGN KEY ("sourceTurnId") REFERENCES "StoryTurn"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ImageTask" ADD CONSTRAINT "ImageTask_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ImageTask" ADD CONSTRAINT "ImageTask_storyId_fkey" FOREIGN KEY ("storyId") REFERENCES "Story"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ImageTask" ADD CONSTRAINT "ImageTask_turnId_fkey" FOREIGN KEY ("turnId") REFERENCES "StoryTurn"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ImageTask" ADD CONSTRAINT "ImageTask_modelConfigId_fkey" FOREIGN KEY ("modelConfigId") REFERENCES "ModelConfig"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ImageTask" ADD CONSTRAINT "ImageTask_resultImageId_fkey" FOREIGN KEY ("resultImageId") REFERENCES "StoryImage"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Backfill every existing story with one default chapter and scene.
INSERT INTO "StoryChapter" ("id", "storyId", "title", "order", "status", "createdAt", "updatedAt")
SELECT 'c' || md5(story."id"), story."id", '第一章', 1, 'ACTIVE'::"StoryChapterStatus", story."createdAt", CURRENT_TIMESTAMP
FROM "Story" AS story
ON CONFLICT ("storyId", "order") DO NOTHING;

INSERT INTO "StoryScene" ("id", "storyId", "chapterId", "title", "participants", "order", "status", "createdAt", "updatedAt")
SELECT
  'c' || md5('scene_' || story."id"),
  story."id",
  'c' || md5(story."id"),
  '开场',
  ARRAY(
    SELECT participant."id"
    FROM "StoryParticipant" AS participant
    WHERE participant."storyId" = story."id"
    ORDER BY participant."displayOrder", participant."createdAt"
  ),
  1,
  'ACTIVE'::"StorySceneStatus",
  story."createdAt",
  CURRENT_TIMESTAMP
FROM "Story" AS story
ON CONFLICT ("storyId", "order") DO NOTHING;

UPDATE "StoryTurn" AS turn
SET "chapterId" = 'c' || md5(turn."storyId"),
    "sceneId" = 'c' || md5('scene_' || turn."storyId")
WHERE turn."chapterId" IS NULL OR turn."sceneId" IS NULL;
