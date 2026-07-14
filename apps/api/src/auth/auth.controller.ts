import {
  Body,
  Controller,
  Get,
  Patch,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { AuthService } from './auth.service';
import { AuthGuard } from './auth.guard';
import { CurrentUser } from '../common/current-user';
import type { AuthenticatedUser } from './auth.types';
import { RedisService } from '../redis/redis.service';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly redis: RedisService,
  ) {}

  @Post('register')
  async register(
    @Body() body: unknown,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    await this.redis.consumeLimit(`register:${request.ip}`, 8, 3600);
    const user = await this.auth.register(body);
    const session = await this.auth.issueSession(user);
    this.setCookies(response, session.accessToken, session.refreshToken);
    return { user };
  }

  @Post('login')
  async login(
    @Body() body: unknown,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    await this.redis.consumeLimit(`login:${request.ip}`, 20, 900);
    const session = await this.auth.login(body);
    this.setCookies(response, session.accessToken, session.refreshToken);
    return { user: session.user };
  }

  @Post('refresh')
  async refresh(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const refreshToken = (request.cookies as Record<string, string> | undefined)
      ?.refresh_token;
    const session = await this.auth.refresh(refreshToken ?? '');
    this.setCookies(response, session.accessToken, session.refreshToken);
    return { user: session.user };
  }

  @Post('logout')
  async logout(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const refreshToken = (request.cookies as Record<string, string> | undefined)
      ?.refresh_token;
    await this.auth.revoke(refreshToken);
    response.clearCookie('access_token', { path: '/' });
    response.clearCookie('refresh_token', { path: '/api/v1/auth' });
    return { success: true };
  }

  @Get('me')
  @UseGuards(AuthGuard)
  me(@CurrentUser() user: AuthenticatedUser) {
    return { user };
  }

  @Patch('password')
  @UseGuards(AuthGuard)
  async changePassword(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: { currentPassword?: string; nextPassword?: string },
  ) {
    await this.auth.changePassword(
      user.id,
      body.currentPassword ?? '',
      body.nextPassword ?? '',
    );
    return { success: true };
  }

  private setCookies(
    response: Response,
    accessToken: string,
    refreshToken: string,
  ): void {
    const secure = process.env.NODE_ENV === 'production';
    response.cookie('access_token', accessToken, {
      httpOnly: true,
      sameSite: 'strict',
      secure,
      path: '/',
      maxAge: 15 * 60 * 1000,
    });
    response.cookie('refresh_token', refreshToken, {
      httpOnly: true,
      sameSite: 'strict',
      secure,
      path: '/api/v1/auth',
      maxAge: Number(process.env.REFRESH_TOKEN_TTL_DAYS ?? 30) * 86_400_000,
    });
  }
}
