import { Inject, Injectable } from '@nestjs/common';
import { RedisService } from './redis.service.js';

@Injectable()
export class RateLimitService {
  constructor(@Inject(RedisService) private readonly redis: RedisService) {}

  /** Fixed-window counter. True while the caller is within `limit` per `windowSeconds`. */
  async allow(bucket: string, id: string, limit: number, windowSeconds: number): Promise<boolean> {
    const key = this.redis.key('rl', bucket, id);
    const count = await this.redis.client.incr(key);
    if (count === 1 || (await this.redis.client.ttl(key)) < 0) {
      await this.redis.client.expire(key, windowSeconds);
    }
    return count <= limit;
  }

  /** Cooldown gate: true only for the first caller within `seconds`. seconds=0 disables. */
  async cooldown(bucket: string, id: string, seconds: number): Promise<boolean> {
    if (seconds <= 0) return true;
    const res = await this.redis.client.set(
      this.redis.key('cd', bucket, id),
      '1',
      'EX',
      seconds,
      'NX',
    );
    return res === 'OK';
  }
}
