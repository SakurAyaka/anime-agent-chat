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
import type { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser } from '../common/current-user';
import { CharactersService } from './characters.service';

@Controller()
@UseGuards(AuthGuard)
export class CharactersController {
  constructor(private readonly characters: CharactersService) {}

  @Get('characters')
  list(@CurrentUser() user: AuthenticatedUser) {
    return this.characters.list(user.id);
  }

  @Get('characters/:id')
  get(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.characters.get(user.id, id);
  }

  @Post('characters')
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: { profile?: unknown; summary?: string; changeNote?: string },
  ) {
    return this.characters.create(user.id, body);
  }

  @Patch('characters/:id')
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.characters.update(user.id, id, body);
  }

  @Delete('characters/:id')
  async remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    await this.characters.remove(user.id, id);
    return { deleted: true };
  }

  @Post('characters/:id/versions')
  addVersion(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: { profile?: unknown; changeNote?: string },
  ) {
    return this.characters.addVersion(user.id, id, body);
  }

  @Patch('characters/:id/archive')
  archive(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.characters.archive(user.id, id);
  }

  @Get('character-drafts')
  drafts(@CurrentUser() user: AuthenticatedUser) {
    return this.characters.drafts(user.id);
  }

  @Post('character-drafts')
  createDraft(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: { name?: string; payload?: unknown },
  ) {
    return this.characters.createDraft(user.id, body);
  }

  @Patch('character-drafts/:id')
  updateDraft(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: { name?: string; payload?: unknown },
  ) {
    return this.characters.updateDraft(user.id, id, body);
  }

  @Post('character-drafts/:id/finalize')
  finalizeDraft(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: { summary?: string; changeNote?: string },
  ) {
    return this.characters.finalizeDraft(user.id, id, body);
  }
}
