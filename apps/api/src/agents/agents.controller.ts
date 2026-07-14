import { Controller, Get, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard';
import { skillRegistry } from './skills';

@Controller('agent-skills')
@UseGuards(AuthGuard)
export class AgentsController {
  @Get()
  list() {
    return [...skillRegistry.values()].map((skill) => ({
      id: skill.id,
      version: skill.version,
      stage: skill.stage,
      mode: skill.mode,
      description: skill.description,
    }));
  }
}
