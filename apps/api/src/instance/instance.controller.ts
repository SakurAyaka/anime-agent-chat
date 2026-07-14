import {
  Body,
  Controller,
  Get,
  Patch,
  Post,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { InstanceService } from './instance.service';
import { AuthService } from '../auth/auth.service';
import { AuthGuard } from '../auth/auth.guard';
import { AdminGuard } from '../auth/admin.guard';

@Controller('instance')
export class InstanceController {
  constructor(
    private readonly instance: InstanceService,
    private readonly auth: AuthService,
  ) {}

  @Get('status')
  status() {
    return this.instance.status();
  }

  @Post('bootstrap')
  async bootstrap(
    @Body() body: unknown,
    @Res({ passthrough: true }) response: Response,
  ) {
    const user = await this.instance.bootstrap(body);
    const session = await this.auth.issueSession(user);
    response.cookie('access_token', session.accessToken, {
      httpOnly: true,
      sameSite: 'strict',
      path: '/',
      maxAge: 900000,
    });
    response.cookie('refresh_token', session.refreshToken, {
      httpOnly: true,
      sameSite: 'strict',
      path: '/api/v1/auth',
      maxAge: Number(process.env.REFRESH_TOKEN_TTL_DAYS ?? 30) * 86_400_000,
    });
    return { user };
  }

  @Patch('settings')
  @UseGuards(AuthGuard, AdminGuard)
  updateSettings(
    @Body()
    body: {
      registrationMode: 'OPEN' | 'INVITE_ONLY' | 'CLOSED';
      maxUsers: number;
    },
  ) {
    return this.instance.updateSettings(body.registrationMode, body.maxUsers);
  }
}
