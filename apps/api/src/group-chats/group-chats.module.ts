import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ModelsModule } from '../models/models.module';
import { GroupChatsController } from './group-chats.controller';
import { GroupChatsService } from './group-chats.service';

@Module({
  imports: [AuthModule, ModelsModule],
  controllers: [GroupChatsController],
  providers: [GroupChatsService],
})
export class GroupChatsModule {}
