import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard';
import { AdminGuard } from '../auth/admin.guard';
import type { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser } from '../common/current-user';
import { EvaluationsService } from './evaluations.service';

@Controller('evaluations')
@UseGuards(AuthGuard, AdminGuard)
export class EvaluationsController {
  constructor(private readonly evaluations: EvaluationsService) {}

  @Get('cases')
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query('characterId') characterId?: string,
  ) {
    return this.evaluations.list(user.id, characterId);
  }

  @Post('cases')
  create(@CurrentUser() user: AuthenticatedUser, @Body() body: unknown) {
    return this.evaluations.create(user.id, body);
  }

  @Post('cases/:id/run')
  run(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.evaluations.run(user.id, id, body);
  }

  @Get('stories')
  storyQuality() {
    return this.evaluations.storyQuality();
  }

  @Get('usage')
  usage(@CurrentUser() user: AuthenticatedUser) {
    return this.evaluations.usage(user.id);
  }
}
