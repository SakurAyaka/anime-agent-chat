import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ModelsModule } from '../models/models.module';
import { StoriesController } from './stories.controller';
import { StoriesService } from './stories.service';
import { StoryImagesService } from './story-images.service';
import { StoryImageStorageService } from './story-image-storage.service';
import { CharacterImageResearchService } from '../characters/character-image-research.service';
import { CharacterResearchService } from '../characters/character-research.service';

@Module({
  imports: [AuthModule, ModelsModule],
  controllers: [StoriesController],
  providers: [
    StoriesService,
    StoryImagesService,
    StoryImageStorageService,
    CharacterImageResearchService,
    CharacterResearchService,
  ],
})
export class StoriesModule {}
