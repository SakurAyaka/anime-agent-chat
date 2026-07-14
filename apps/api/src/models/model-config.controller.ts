import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard';
import { CurrentUser } from '../common/current-user';
import type { AuthenticatedUser } from '../auth/auth.types';
import { ModelConfigService } from './model-config.service';

@Controller('model-configs')
@UseGuards(AuthGuard)
export class ModelConfigController {
  constructor(private readonly configs: ModelConfigService) {}

  @Get()
  list(@CurrentUser() user: AuthenticatedUser) {
    return this.configs.list(user.id);
  }

  @Post()
  create(@CurrentUser() user: AuthenticatedUser, @Body() body: unknown) {
    return this.configs.create(user.id, body);
  }

  @Patch(':id')
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.configs.update(user.id, id, body);
  }

  @Patch(':id/disable')
  disable(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.configs.disable(user.id, id);
  }

  @Delete(':id')
  async remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    await this.configs.remove(user.id, id);
    return { success: true };
  }
}
