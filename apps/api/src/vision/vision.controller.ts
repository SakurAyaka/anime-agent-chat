import {
  Body,
  Controller,
  Post,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { AuthGuard } from '../auth/auth.guard';
import type { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser } from '../common/current-user';
import { VisionService, type UploadedVisionImage } from './vision.service';

@Controller('vision')
@UseGuards(AuthGuard)
export class VisionController {
  constructor(private readonly vision: VisionService) {}

  @Post('describe')
  @UseInterceptors(
    FileInterceptor('image', {
      limits: { files: 1, fileSize: 10 * 1024 * 1024 },
    }),
  )
  describe(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: unknown,
    @UploadedFile() image?: UploadedVisionImage,
  ) {
    return this.vision.describe(user.id, body, image);
  }
}
