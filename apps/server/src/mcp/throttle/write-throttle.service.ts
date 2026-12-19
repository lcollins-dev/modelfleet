import { Injectable } from '@nestjs/common';
import { InjectThrottlerStorage, ThrottlerException, ThrottlerStorage, seconds } from '@nestjs/throttler';

import { ApiKey } from '@/core/api-key/entities/api-key.entity';

import { ConfigService } from '@/config/config.service';

import { McpThrottleRefusal } from '../errors/mcp-throttle-refusal';

const THROTTLER_NAME = 'mcp-write';
const REFUSAL = new McpThrottleRefusal('Each key making changes');

/** Counts a key's writes on the throttler's own storage, on top of the per-key limit every request meets. */
@Injectable()
export class WriteThrottleService {
  constructor(
    @InjectThrottlerStorage() private readonly storage: ThrottlerStorage,
    private readonly configService: ConfigService
  ) {}

  async count(caller: ApiKey): Promise<void> {
    const ttl = seconds(this.configService.mcpRateLimitWindowSecs);
    const limit = this.configService.mcpWriteMaxRequests;
    const record = await this.storage.increment(`${THROTTLER_NAME}:${caller.id}`, ttl, limit, ttl, THROTTLER_NAME);

    if (record.isBlocked) {
      throw new ThrottlerException(REFUSAL.describe({ ttl, limit, timeToBlockExpire: record.timeToBlockExpire }));
    }
  }
}
