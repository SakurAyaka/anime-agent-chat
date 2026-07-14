import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ModelConfigController } from './model-config.controller';
import { ModelConfigService } from './model-config.service';
import { OpenAiCompatibleProvider } from './openai-compatible.provider';
import { OpenAiCompatibleImageProvider } from './openai-compatible-image.provider';

@Module({
  imports: [AuthModule],
  controllers: [ModelConfigController],
  providers: [
    ModelConfigService,
    OpenAiCompatibleProvider,
    OpenAiCompatibleImageProvider,
  ],
  exports: [
    ModelConfigService,
    OpenAiCompatibleProvider,
    OpenAiCompatibleImageProvider,
  ],
})
export class ModelsModule {}
