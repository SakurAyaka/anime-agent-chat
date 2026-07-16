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
import { GroupChatsService } from './group-chats.service';

@Controller('group-chats')
@UseGuards(AuthGuard)
export class GroupChatsController {
  constructor(private readonly groupChats: GroupChatsService) {}

  @Get()
  list(@CurrentUser() user: AuthenticatedUser) {
    return this.groupChats.list(user.id);
  }

  @Post()
  create(@CurrentUser() user: AuthenticatedUser, @Body() body: unknown) {
    return this.groupChats.create(user.id, body);
  }

  @Get(':id')
  get(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.groupChats.get(user.id, id);
  }

  @Patch(':id')
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.groupChats.update(user.id, id, body);
  }

  @Patch(':id/participants/:participantId')
  updateParticipant(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Param('participantId') participantId: string,
    @Body() body: unknown,
  ) {
    return this.groupChats.updateParticipant(user.id, id, participantId, body);
  }

  @Post(':id/messages')
  send(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.groupChats.send(user.id, id, body);
  }

  @Delete(':id')
  async remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    await this.groupChats.remove(user.id, id);
    return { deleted: true };
  }
}
