-- CreateEnum
CREATE TYPE "ModelPurpose" AS ENUM ('TEXT', 'IMAGE');

-- AlterEnum
ALTER TYPE "ModelUsageType" ADD VALUE 'IMAGE';

-- AlterTable
ALTER TABLE "ModelConfig" DROP COLUMN "isDefault",
ADD COLUMN     "purpose" "ModelPurpose" NOT NULL DEFAULT 'TEXT';

-- CreateTable
CREATE TABLE "CharacterReferenceImage" (
    "id" TEXT NOT NULL,
    "characterId" TEXT NOT NULL,
    "imageUrl" TEXT NOT NULL,
    "sourcePageUrl" TEXT NOT NULL,
    "sourceTitle" TEXT,
    "sourceDomain" TEXT NOT NULL,
    "official" BOOLEAN NOT NULL DEFAULT true,
    "mimeType" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CharacterReferenceImage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StoryImage" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "storyId" TEXT NOT NULL,
    "turnId" TEXT,
    "modelConfigId" TEXT NOT NULL,
    "prompt" TEXT NOT NULL,
    "constraints" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "size" TEXT NOT NULL,
    "referenceImageUrl" TEXT,
    "referenceSourceUrl" TEXT,
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StoryImage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CharacterReferenceImage_characterId_official_updatedAt_idx" ON "CharacterReferenceImage"("characterId", "official", "updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "CharacterReferenceImage_characterId_imageUrl_key" ON "CharacterReferenceImage"("characterId", "imageUrl");

-- CreateIndex
CREATE INDEX "StoryImage_ownerId_createdAt_idx" ON "StoryImage"("ownerId", "createdAt");

-- CreateIndex
CREATE INDEX "StoryImage_storyId_createdAt_idx" ON "StoryImage"("storyId", "createdAt");

-- AddForeignKey
ALTER TABLE "CharacterReferenceImage" ADD CONSTRAINT "CharacterReferenceImage_characterId_fkey" FOREIGN KEY ("characterId") REFERENCES "Character"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoryImage" ADD CONSTRAINT "StoryImage_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoryImage" ADD CONSTRAINT "StoryImage_storyId_fkey" FOREIGN KEY ("storyId") REFERENCES "Story"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoryImage" ADD CONSTRAINT "StoryImage_turnId_fkey" FOREIGN KEY ("turnId") REFERENCES "StoryTurn"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoryImage" ADD CONSTRAINT "StoryImage_modelConfigId_fkey" FOREIGN KEY ("modelConfigId") REFERENCES "ModelConfig"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
