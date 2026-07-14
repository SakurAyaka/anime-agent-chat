import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ModelsModule } from '../models/models.module';
import { VisionController } from './vision.controller';
import { VisionService } from './vision.service';

@Module({
  imports: [AuthModule, ModelsModule],
  controllers: [VisionController],
  providers: [VisionService],
})
export class VisionModule {}
