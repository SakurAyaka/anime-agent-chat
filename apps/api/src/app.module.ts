import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import cookieParser from 'cookie-parser';
import { AppController } from './app.controller';
import { PrismaModule } from './prisma/prisma.module';
import { RedisModule } from './redis/redis.module';
import { AuthModule } from './auth/auth.module';
import { InstanceModule } from './instance/instance.module';
import { AdminModule } from './admin/admin.module';
import { CryptoModule } from './crypto/crypto.module';
import { ModelsModule } from './models/models.module';
import { CharactersModule } from './characters/characters.module';
import { MemoriesModule } from './memories/memories.module';
import { ConversationsModule } from './conversations/conversations.module';
import { EvaluationsModule } from './evaluations/evaluations.module';
import { AgentsModule } from './agents/agents.module';
import { StoriesModule } from './stories/stories.module';
import { VisionModule } from './vision/vision.module';
import { GroupChatsModule } from './group-chats/group-chats.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ['../../.env', '.env'],
    }),
    PrismaModule,
    RedisModule,
    AuthModule,
    InstanceModule,
    AdminModule,
    CryptoModule,
    ModelsModule,
    CharactersModule,
    MemoriesModule,
    ConversationsModule,
    EvaluationsModule,
    AgentsModule,
    StoriesModule,
    VisionModule,
    GroupChatsModule,
  ],
  controllers: [AppController],
  providers: [],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(cookieParser()).forRoutes('*');
  }
}
