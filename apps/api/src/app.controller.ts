import { Controller, Get } from '@nestjs/common';
import type { HealthResponse } from '@anime-agent/api-contracts';

@Controller('health')
export class AppController {
  @Get()
  getHealth(): HealthResponse {
    return {
      status: 'ok',
      service: 'api',
      timestamp: new Date().toISOString(),
    };
  }
}
