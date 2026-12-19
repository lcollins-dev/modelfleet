import { ThrottlerException, ThrottlerStorageService } from '@nestjs/throttler';
import { afterEach, describe, expect, it } from 'vitest';

import { WriteThrottleService } from './write-throttle.service';
import { ConfigService } from '@/config/config.service';

import { buildApiKey } from '@/test/api-key.factory';

describe('WriteThrottleService', () => {
  const storage = new ThrottlerStorageService();
  const throttle = new WriteThrottleService(storage, {
    mcpRateLimitWindowSecs: 60,
    mcpWriteMaxRequests: 2,
  } as unknown as ConfigService);

  afterEach(() => {
    storage.onApplicationShutdown();
  });

  it('lets a key write up to the limit, then refuses it, naming the limit and the wait', async () => {
    const caller = buildApiKey({ id: 40 });

    await throttle.count(caller);
    await throttle.count(caller);

    const refusal = throttle.count(caller);

    await expect(refusal).rejects.toBeInstanceOf(ThrottlerException);
    await expect(refusal).rejects.toThrow(
      'Too many requests. Each key making changes can make 2 requests every 60 seconds. Retry in 60 seconds.'
    );
  });

  it('counts each key apart', async () => {
    const blocked = buildApiKey({ id: 41 });

    await throttle.count(blocked);
    await throttle.count(blocked);

    await expect(throttle.count(blocked)).rejects.toBeInstanceOf(ThrottlerException);
    await expect(throttle.count(buildApiKey({ id: 42 }))).resolves.toBeUndefined();
  });
});
