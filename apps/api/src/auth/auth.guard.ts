import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { Request } from 'express';
import type { AuthenticatedUser } from './auth.types';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context
      .switchToHttp()
      .getRequest<Request & { user?: AuthenticatedUser }>();
    const bearer = request.headers.authorization?.startsWith('Bearer ')
      ? request.headers.authorization.slice(7)
      : undefined;
    const token =
      bearer ??
      (request.cookies as Record<string, string> | undefined)?.access_token;
    if (!token)
      throw new UnauthorizedException({
        code: 'UNAUTHORIZED',
        message: '请先登录。',
      });
    try {
      const payload = await this.jwt.verifyAsync<AuthenticatedUser>(token, {
        secret: process.env.JWT_SECRET,
      });
      const user = await this.prisma.user.findUnique({
        where: { id: payload.id },
        select: { id: true, username: true, role: true, status: true },
      });
      if (!user || user.status !== 'ACTIVE') throw new Error('inactive user');
      request.user = { id: user.id, username: user.username, role: user.role };
      return true;
    } catch {
      throw new UnauthorizedException({
        code: 'UNAUTHORIZED',
        message: '登录已失效。',
      });
    }
  }
}
