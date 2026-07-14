-- AlterTable
ALTER TABLE "CharacterReferenceImage" ADD COLUMN     "validatedAt" TIMESTAMP(3),
ADD COLUMN     "validation" JSONB NOT NULL DEFAULT '{}',
ADD COLUMN     "verifiedCharacterName" TEXT,
ADD COLUMN     "verifiedSourceTitle" TEXT,
ADD COLUMN     "visualTraits" TEXT;

-- CreateTable
CREATE TABLE "StoryCharacterAppearance" (
    "id" TEXT NOT NULL,
    "storyId" TEXT NOT NULL,
    "participantId" TEXT NOT NULL,
    "characterId" TEXT NOT NULL,
    "characterVersionId" TEXT NOT NULL,
    "canonicalReferenceId" TEXT,
    "anchorImageId" TEXT,
    "immutableTraits" TEXT NOT NULL,
    "mutableState" JSONB NOT NULL DEFAULT '{}',
    "sourceKind" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StoryCharacterAppearance_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "StoryCharacterAppearance_participantId_key" ON "StoryCharacterAppearance"("participantId");

-- CreateIndex
CREATE INDEX "StoryCharacterAppearance_storyId_updatedAt_idx" ON "StoryCharacterAppearance"("storyId", "updatedAt");

-- CreateIndex
CREATE INDEX "StoryCharacterAppearance_characterId_updatedAt_idx" ON "StoryCharacterAppearance"("characterId", "updatedAt");

-- AddForeignKey
ALTER TABLE "StoryCharacterAppearance" ADD CONSTRAINT "StoryCharacterAppearance_storyId_fkey" FOREIGN KEY ("storyId") REFERENCES "Story"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoryCharacterAppearance" ADD CONSTRAINT "StoryCharacterAppearance_participantId_fkey" FOREIGN KEY ("participantId") REFERENCES "StoryParticipant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoryCharacterAppearance" ADD CONSTRAINT "StoryCharacterAppearance_characterId_fkey" FOREIGN KEY ("characterId") REFERENCES "Character"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoryCharacterAppearance" ADD CONSTRAINT "StoryCharacterAppearance_characterVersionId_fkey" FOREIGN KEY ("characterVersionId") REFERENCES "CharacterVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoryCharacterAppearance" ADD CONSTRAINT "StoryCharacterAppearance_canonicalReferenceId_fkey" FOREIGN KEY ("canonicalReferenceId") REFERENCES "CharacterReferenceImage"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoryCharacterAppearance" ADD CONSTRAINT "StoryCharacterAppearance_anchorImageId_fkey" FOREIGN KEY ("anchorImageId") REFERENCES "StoryImage"("id") ON DELETE SET NULL ON UPDATE CASCADE;
