import {
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Prisma } from '@prisma/client';
import * as argon2 from 'argon2';
import { createHash, randomBytes } from 'node:crypto';
import { credentialsSchema, registerSchema } from '@anime-agent/api-contracts';
import { PrismaService } from '../prisma/prisma.service';
import { DomainError } from '../common/domain-error';
import { parseInput } from '../common/zod';

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
  ) {}

  normalizeUsername(username: string): string {
    return username.trim().toLocaleLowerCase('en-US');
  }

  async hashPassword(password: string): Promise<string> {
    return argon2.hash(password, { type: argon2.argon2id });
  }

  async register(input: unknown) {
    const data = parseInput(registerSchema, input);
    const setting = await this.prisma.instanceSetting.upsert({
      where: { id: 'default' },
      update: {},
      create: { id: 'default' },
    });
    if (!setting.initialized) {
      throw new DomainError(
        'INSTANCE_NOT_INITIALIZED',
        '请先创建实例管理员。',
        409,
      );
    }
    if (setting.registrationMode !== 'OPEN') {
      throw new ForbiddenException({
        code: 'REGISTRATION_CLOSED',
        message: '当前实例未开放注册。',
      });
    }
    const count = await this.prisma.user.count();
    if (setting.maxUsers > 0 && count >= setting.maxUsers) {
      throw new ForbiddenException({
        code: 'USER_LIMIT_REACHED',
        message: '实例用户数已达上限。',
      });
    }
    return this.createUser(data, 'USER');
  }

  async createUser(
    data: { username: string; password: string; displayName?: string },
    role: 'ADMIN' | 'USER',
  ) {
    try {
      const user = await this.prisma.user.create({
        data: {
          username: data.username.trim(),
          usernameNormalized: this.normalizeUsername(data.username),
          displayName: data.displayName,
          passwordHash: await this.hashPassword(data.password),
          role,
        },
      });
      return this.publicUser(user);
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new DomainError('USERNAME_TAKEN', '用户名已被使用。', 409);
      }
      throw error;
    }
  }

  async login(input: unknown) {
    const data = parseInput(credentialsSchema, input);
    const user = await this.prisma.user.findUnique({
      where: { usernameNormalized: this.normalizeUsername(data.username) },
    });
    if (!user || !(await argon2.verify(user.passwordHash, data.password))) {
      throw new UnauthorizedException({
        code: 'INVALID_CREDENTIALS',
        message: '用户名或密码错误。',
      });
    }
    if (user.status !== 'ACTIVE') {
      throw new ForbiddenException({
        code: 'USER_DISABLED',
        message: '账户已被禁用。',
      });
    }
    await this.prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    });
    return this.issueSession(this.publicUser(user));
  }

  async issueSession(user: {
    id: string;
    username: string;
    role: 'ADMIN' | 'USER';
  }) {
    const accessToken = await this.jwt.signAsync(user, {
      secret: process.env.JWT_SECRET,
      expiresIn: (process.env.ACCESS_TOKEN_TTL ?? '15m') as never,
    });
    const refreshToken = randomBytes(48).toString('base64url');
    const days = Number(process.env.REFRESH_TOKEN_TTL_DAYS ?? 30);
    await this.prisma.refreshToken.create({
      data: {
        tokenHash: this.hashToken(refreshToken),
        userId: user.id,
        expiresAt: new Date(Date.now() + days * 86_400_000),
      },
    });
    return { accessToken, refreshToken, user };
  }

  async refresh(token: string) {
    const stored = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: this.hashToken(token) },
      include: { user: true },
    });
    if (
      !stored ||
      stored.revokedAt ||
      stored.expiresAt <= new Date() ||
      stored.user.status !== 'ACTIVE'
    ) {
      throw new UnauthorizedException({
        code: 'INVALID_REFRESH_TOKEN',
        message: '登录已失效。',
      });
    }
    await this.prisma.refreshToken.update({
      where: { id: stored.id },
      data: { revokedAt: new Date() },
    });
    return this.issueSession(this.publicUser(stored.user));
  }

  async revoke(token?: string): Promise<void> {
    if (!token) return;
    await this.prisma.refreshToken.updateMany({
      where: { tokenHash: this.hashToken(token), revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  async changePassword(
    userId: string,
    currentPassword: string,
    nextPassword: string,
  ): Promise<void> {
    const parsed = parseInput(credentialsSchema.pick({ password: true }), {
      password: nextPassword,
    });
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
    });
    if (!(await argon2.verify(user.passwordHash, currentPassword))) {
      throw new UnauthorizedException({
        code: 'INVALID_CREDENTIALS',
        message: '当前密码错误。',
      });
    }
    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id: userId },
        data: { passwordHash: await this.hashPassword(parsed.password) },
      }),
      this.prisma.refreshToken.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    ]);
  }

  private hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  publicUser(user: {
    id: string;
    username: string;
    displayName: string | null;
    role: 'ADMIN' | 'USER';
  }) {
    return {
      id: user.id,
      username: user.username,
      displayName: user.displayName,
      role: user.role,
    };
  }
}
