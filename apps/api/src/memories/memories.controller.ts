import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard';
import { AdminGuard } from '../auth/admin.guard';
import type { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser } from '../common/current-user';
import { MemoriesService } from './memories.service';

@Controller('memories')
@UseGuards(AuthGuard, AdminGuard)
export class MemoriesController {
  constructor(private readonly memories: MemoriesService) {}

  @Get()
  list(@Query('characterId') characterId?: string) {
    return this.memories.listAdmin(characterId);
  }

  @Post()
  create(@CurrentUser() user: AuthenticatedUser, @Body() body: unknown) {
    return this.memories.create(user.id, body);
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() body: unknown) {
    return this.memories.updateAdmin(id, body);
  }

  @Delete(':id')
  async remove(@Param('id') id: string) {
    await this.memories.removeAdmin(id);
    return { success: true };
  }
}
