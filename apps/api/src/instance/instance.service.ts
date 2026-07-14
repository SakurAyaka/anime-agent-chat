import { ConflictException, Injectable } from '@nestjs/common';
import { bootstrapAdminSchema } from '@anime-agent/api-contracts';
import { PrismaService } from '../prisma/prisma.service';
import { AuthService } from '../auth/auth.service';
import { parseInput } from '../common/zod';

@Injectable()
export class InstanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auth: AuthService,
  ) {}

  async status() {
    const setting = await this.prisma.instanceSetting.findUnique({
      where: { id: 'default' },
    });
    return {
      initialized: setting?.initialized ?? false,
      registrationMode:
        setting?.registrationMode ?? process.env.REGISTRATION_MODE ?? 'OPEN',
      maxUsers: setting?.maxUsers ?? Number(process.env.MAX_USERS ?? 20),
    };
  }

  async bootstrap(input: unknown) {
    const data = parseInput(bootstrapAdminSchema, input);
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('anime-agent-instance-bootstrap'))`;
      const existingUsers = await tx.user.count();
      if (existingUsers > 0) {
        throw new ConflictException({
          code: 'INSTANCE_ALREADY_INITIALIZED',
          message: '实例已经初始化。',
        });
      }
      const user = await tx.user.create({
        data: {
          username: data.username.trim(),
          usernameNormalized: this.auth.normalizeUsername(data.username),
          displayName: data.displayName,
          passwordHash: await this.auth.hashPassword(data.password),
          role: 'ADMIN',
        },
      });
      await tx.instanceSetting.upsert({
        where: { id: 'default' },
        update: { initialized: true },
        create: {
          id: 'default',
          initialized: true,
          registrationMode:
            (process.env.REGISTRATION_MODE as
              'OPEN' | 'INVITE_ONLY' | 'CLOSED') ?? 'OPEN',
          maxUsers: Number(process.env.MAX_USERS ?? 20),
        },
      });
      return this.auth.publicUser(user);
    });
  }

  async updateSettings(
    registrationMode: 'OPEN' | 'INVITE_ONLY' | 'CLOSED',
    maxUsers: number,
  ) {
    if (
      !['OPEN', 'INVITE_ONLY', 'CLOSED'].includes(registrationMode) ||
      !Number.isInteger(maxUsers) ||
      maxUsers < 0
    ) {
      throw new ConflictException({
        code: 'VALIDATION_ERROR',
        message: '实例设置无效。',
      });
    }
    return this.prisma.instanceSetting.update({
      where: { id: 'default' },
      data: { registrationMode, maxUsers },
      select: { initialized: true, registrationMode: true, maxUsers: true },
    });
  }
}
