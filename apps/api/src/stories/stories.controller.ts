import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { AuthGuard } from '../auth/auth.guard';
import type { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser } from '../common/current-user';
import { StoriesService, type StoryStreamEvent } from './stories.service';
import { StoryImagesService } from './story-images.service';

@Controller('stories')
@UseGuards(AuthGuard)
export class StoriesController {
  constructor(
    private readonly stories: StoriesService,
    private readonly images: StoryImagesService,
  ) {}

  @Get()
  list(@CurrentUser() user: AuthenticatedUser) {
    return this.stories.list(user.id);
  }

  @Post()
  create(@CurrentUser() user: AuthenticatedUser, @Body() body: unknown) {
    return this.stories.create(user.id, body);
  }

  @Get(':id')
  get(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.stories.get(user.id, id);
  }

  @Post(':id/participants')
  addParticipant(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.stories.addParticipant(user.id, id, body);
  }

  @Patch(':id/participants/:participantId')
  updateParticipant(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Param('participantId') participantId: string,
    @Body() body: unknown,
  ) {
    return this.stories.updateParticipant(user.id, id, participantId, body);
  }

  @Delete(':id/participants/:participantId')
  async removeParticipant(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Param('participantId') participantId: string,
  ) {
    await this.stories.removeParticipant(user.id, id, participantId);
    return { deleted: true };
  }

  @Get(':id/facts')
  listFacts(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.stories.listFacts(user.id, id);
  }

  @Post(':id/facts')
  createFact(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.stories.createFact(user.id, id, body);
  }

  @Patch(':id/facts/:factId')
  updateFact(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Param('factId') factId: string,
    @Body() body: unknown,
  ) {
    return this.stories.updateFact(user.id, id, factId, body);
  }

  @Delete(':id/facts/:factId')
  async removeFact(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Param('factId') factId: string,
  ) {
    await this.stories.removeFact(user.id, id, factId);
    return { deleted: true };
  }

  @Patch(':id/participants/:participantId/knowledge/:factId')
  setParticipantKnowledge(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Param('participantId') participantId: string,
    @Param('factId') factId: string,
    @Body() body: unknown,
  ) {
    return this.stories.setParticipantKnowledge(
      user.id,
      id,
      participantId,
      factId,
      body,
    );
  }

  @Post(':id/chapters')
  createChapter(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.stories.createChapter(user.id, id, body);
  }

  @Patch(':id/chapters/:chapterId')
  updateChapter(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Param('chapterId') chapterId: string,
    @Body() body: unknown,
  ) {
    return this.stories.updateChapter(user.id, id, chapterId, body);
  }

  @Delete(':id/chapters/:chapterId')
  async removeChapter(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Param('chapterId') chapterId: string,
  ) {
    await this.stories.removeChapter(user.id, id, chapterId);
    return { deleted: true };
  }

  @Post(':id/scenes')
  createScene(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.stories.createScene(user.id, id, body);
  }

  @Patch(':id/scenes/:sceneId')
  updateScene(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Param('sceneId') sceneId: string,
    @Body() body: unknown,
  ) {
    return this.stories.updateScene(user.id, id, sceneId, body);
  }

  @Delete(':id/scenes/:sceneId')
  async removeScene(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Param('sceneId') sceneId: string,
  ) {
    await this.stories.removeScene(user.id, id, sceneId);
    return { deleted: true };
  }

  @Post(':id/plot-threads')
  createPlotThread(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.stories.createPlotThread(user.id, id, body);
  }

  @Patch(':id/plot-threads/:threadId')
  updatePlotThread(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Param('threadId') threadId: string,
    @Body() body: unknown,
  ) {
    return this.stories.updatePlotThread(user.id, id, threadId, body);
  }

  @Delete(':id/plot-threads/:threadId')
  async removePlotThread(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Param('threadId') threadId: string,
  ) {
    await this.stories.removePlotThread(user.id, id, threadId);
    return { deleted: true };
  }

  @Post(':id/snapshots')
  createSnapshot(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: { name?: string; sourceTurnId?: string },
  ) {
    return this.stories.createSnapshot(
      user.id,
      id,
      body.name ?? '手动快照',
      body.sourceTurnId,
    );
  }

  @Post(':id/branches')
  createBranch(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.stories.createBranch(user.id, id, body);
  }

  @Patch(':id')
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.stories.update(user.id, id, body);
  }

  @Delete(':id')
  async remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    await this.stories.remove(user.id, id);
    return { deleted: true };
  }

  @Post(':id/images')
  createImage(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.images.create(user.id, id, body);
  }

  @Get(':id/image-tasks')
  listImageTasks(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.images.listTasks(user.id, id);
  }

  @Get(':id/image-tasks/:taskId')
  getImageTask(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Param('taskId') taskId: string,
  ) {
    return this.images.getTask(user.id, id, taskId);
  }

  @Post(':id/image-tasks/:taskId/cancel')
  cancelImageTask(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Param('taskId') taskId: string,
  ) {
    return this.images.cancelTask(user.id, id, taskId);
  }

  @Post(':id/image-tasks/:taskId/retry')
  retryImageTask(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Param('taskId') taskId: string,
  ) {
    return this.images.retryTask(user.id, id, taskId);
  }

  @Get(':id/images/:imageId/content')
  async imageContent(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Param('imageId') imageId: string,
    @Res() response: Response,
  ) {
    const image = await this.images.content(user.id, id, imageId);
    response.type(image.mimeType).send(Buffer.from(image.bytes));
  }

  @Delete(':id/images/:imageId')
  async removeImage(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Param('imageId') imageId: string,
  ) {
    await this.images.remove(user.id, id, imageId);
    return { deleted: true };
  }
  @Post(':id/lore')
  createLore(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.stories.createLore(user.id, id, body);
  }

  @Patch(':id/lore/:entryId')
  updateLore(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Param('entryId') entryId: string,
    @Body() body: unknown,
  ) {
    return this.stories.updateLore(user.id, id, entryId, body);
  }

  @Delete(':id/lore/:entryId')
  async removeLore(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Param('entryId') entryId: string,
  ) {
    await this.stories.removeLore(user.id, id, entryId);
    return { deleted: true };
  }

  @Patch(':id/turns/:turnId')
  updateTurn(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Param('turnId') turnId: string,
    @Body() body: unknown,
  ) {
    return this.stories.updateTurn(user.id, id, turnId, body);
  }

  @Delete(':id/turns/:turnId')
  async removeTurn(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Param('turnId') turnId: string,
  ) {
    await this.stories.removeTurn(user.id, id, turnId);
    return { deleted: true };
  }

  @Post(':id/turns/:turnId/rollback')
  rollback(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Param('turnId') turnId: string,
    @Body() body: unknown,
  ) {
    return this.stories.rollback(user.id, id, turnId, body);
  }

  @Post(':id/cancel')
  cancel(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.stories.cancel(user.id, id);
  }

  @Post(':id/generate')
  async generate(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: unknown,
    @Res() response: Response,
  ) {
    response.status(200);
    response.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    response.setHeader('Cache-Control', 'no-cache, no-transform');
    response.setHeader('Connection', 'keep-alive');
    response.flushHeaders();
    const send = (event: StoryStreamEvent) => {
      response.write(`event: ${event.type}\n`);
      response.write(`data: ${JSON.stringify(event.data)}\n\n`);
    };
    try {
      await this.stories.generate(user.id, id, body, send);
    } catch (error) {
      const payload =
        error && typeof error === 'object' && 'getResponse' in error
          ? (error as { getResponse(): unknown }).getResponse()
          : { code: 'STORY_GENERATION_FAILED', message: '故事生成失败。' };
      send({ type: 'error', data: payload });
    } finally {
      response.end();
    }
  }
}
