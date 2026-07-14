import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ModelsModule } from '../models/models.module';
import { MemoriesModule } from '../memories/memories.module';
import { ConversationsController } from './conversations.controller';
import { ConversationsService } from './conversations.service';
import { ContextBuilderService } from './context-builder.service';

@Module({
  imports: [AuthModule, ModelsModule, MemoriesModule],
  controllers: [ConversationsController],
  providers: [ConversationsService, ContextBuilderService],
  exports: [ConversationsService, ContextBuilderService],
})
export class ConversationsModule {}
