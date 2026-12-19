import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ThrottlerException, ThrottlerStorage } from '@nestjs/throttler';
import { Mock, beforeEach, describe, expect, it, vi } from 'vitest';

import { EntryPointThrottleService } from './entry-point-throttle.service';

import { IEntryPointThrottle } from '../entry-point';

class ServedController {}

const handle = (): void => undefined;

const BLOCKED = { totalHits: 3, timeToExpire: 60, isBlocked: true, timeToBlockExpire: 42 };

describe('EntryPointThrottleService', () => {
  let increment: Mock<ThrottlerStorage['increment']>;
  let header: Mock;
  let context: ExecutionContext;
  let service: EntryPointThrottleService;

  beforeEach(() => {
    increment = vi
      .fn<ThrottlerStorage['increment']>()
      .mockResolvedValue({ totalHits: 1, timeToExpire: 60, isBlocked: false, timeToBlockExpire: 0 });
    header = vi.fn();
    context = {
      getClass: () => ServedController,
      getHandler: () => handle,
      switchToHttp: () => ({
        getRequest: () => ({ ip: '192.0.2.1', headers: {} }),
        getResponse: () => ({ header }),
      }),
    } as unknown as ExecutionContext;

    service = new EntryPointThrottleService({ increment } as unknown as ThrottlerStorage, new Reflector());
  });

  it('counts a request against the budget under its own name, with headers suffixed by it', async () => {
    const throttle: IEntryPointThrottle = { name: 'gateway-address', ttl: 60_000, limit: 5 };

    await service.prepare(throttle);
    await service.spend(throttle, context);

    expect(increment).toHaveBeenCalledWith(expect.any(String), 60_000, 5, 60_000, 'gateway-address');
    expect(header).toHaveBeenCalledWith('X-RateLimit-Limit-gateway-address', 5);
  });

  it('tracks a caller by address unless the budget names its own tracker', async () => {
    const getTracker = vi.fn().mockReturnValue('key:7');
    const byAddress: IEntryPointThrottle = { name: 'gateway', ttl: 60_000, limit: 5 };
    const byKey: IEntryPointThrottle = { name: 'gateway', ttl: 60_000, limit: 5, getTracker };

    await service.prepare(byAddress);
    await service.prepare(byKey);
    await service.spend(byAddress, context);
    await service.spend(byKey, context);

    const [addressKey] = increment.mock.calls[0];
    const [trackerKey] = increment.mock.calls[1];

    expect(getTracker).toHaveBeenCalledTimes(1);
    expect(addressKey).not.toBe(trackerKey);
  });

  it('refuses a spent budget in its own words, with the wait', async () => {
    const throttle: IEntryPointThrottle = { name: 'mcp', ttl: 60_000, limit: 2, errorMessage: 'Slow down' };

    increment.mockResolvedValue(BLOCKED);
    await service.prepare(throttle);

    await expect(service.spend(throttle, context)).rejects.toThrow(new ThrottlerException('Slow down'));
    expect(header).toHaveBeenCalledWith('Retry-After-mcp', 42);
  });

  it("refuses a spent budget naming no words in the throttler's own", async () => {
    const throttle: IEntryPointThrottle = { name: 'default', ttl: 60_000, limit: 2 };

    increment.mockResolvedValue(BLOCKED);
    await service.prepare(throttle);

    await expect(service.spend(throttle, context)).rejects.toThrow(new ThrottlerException());
    expect(header).toHaveBeenCalledWith('Retry-After', 42);
  });

  it('refuses to count a budget it never prepared', async () => {
    await expect(service.spend({ name: 'default', ttl: 60_000, limit: 2 }, context)).rejects.toThrow(
      'The default budget was never prepared'
    );
    expect(increment).not.toHaveBeenCalled();
  });
});
