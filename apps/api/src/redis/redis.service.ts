import {
  Injectable,
  Logger,
  OnModuleDestroy,
  ServiceUnavailableException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import Redis from 'ioredis';

@Injectable()
export class RedisService implements OnModuleDestroy {
  private readonly logger = new Logger(RedisService.name);
  private readonly client = new Redis(
    process.env.REDIS_URL ?? 'redis://localhost:6379',
    { lazyConnect: true, maxRetriesPerRequest: 1 },
  );

  async consumeLimit(key: string, limit: number, windowSeconds: number) {
    try {
      await this.ready();
      const count = await this.client.incr(`rate:${key}`);
      if (count === 1) await this.client.expire(`rate:${key}`, windowSeconds);
      if (count > limit) {
        throw new ServiceUnavailableException({
          code: 'RATE_LIMITED',
          message: '请求过于频繁，请稍后再试。',
        });
      }
    } catch (error) {
      if (error instanceof ServiceUnavailableException) throw error;
      this.unavailable(error);
    }
  }

  async acquireLock(key: string, ttlSeconds: number) {
    try {
      await this.ready();
      const token = randomUUID();
      const result = await this.client.set(
        `lock:${key}`,
        token,
        'EX',
        ttlSeconds,
        'NX',
      );
      return result === 'OK' ? token : null;
    } catch (error) {
      this.unavailable(error);
    }
  }

  async releaseLock(key: string, token: string) {
    await this.ready();
    await this.client.eval(
      "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end",
      1,
      `lock:${key}`,
      token,
    );
  }

  async setCancellation(runId: string) {
    await this.ready();
    await this.client.set(`cancel:${runId}`, '1', 'EX', 300);
  }

  async isCancelled(runId: string) {
    await this.ready();
    return (await this.client.exists(`cancel:${runId}`)) === 1;
  }

  async clearCancellation(runId: string) {
    await this.ready();
    await this.client.del(`cancel:${runId}`);
  }

  async enqueue(queue: string, payload: unknown) {
    await this.ready();
    await this.client.lpush(`queue:${queue}`, JSON.stringify(payload));
  }

  async onModuleDestroy(): Promise<void> {
    if (this.client.status !== 'end') await this.client.quit();
  }

  private async ready() {
    if (this.client.status === 'wait') await this.client.connect();
  }

  private unavailable(error: unknown): never {
    this.logger.error('Redis unavailable', error);
    throw new ServiceUnavailableException({
      code: 'REDIS_UNAVAILABLE',
      message: '缓存与并发控制服务暂不可用。',
    });
  }
}
