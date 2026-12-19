import { ExecutionContext, InternalServerErrorException, Logger, NotFoundException } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { EntryPointGuard } from './entry-point.guard';

import { EntryPointResolverService } from '../entry-point-resolver.service';
import { EntryPointThrottleService } from '../throttle/entry-point-throttle.service';

import { IEntryPoint, IEntryPointRequest, IEntryPointThrottle, Listener } from '../entry-point';

class ServedController {}

const BEFORE_AUTH: IEntryPointThrottle = { name: 'before', ttl: 60_000, limit: 10 };
const AFTER_AUTH: IEntryPointThrottle = { name: 'after', ttl: 60_000, limit: 10 };

const setUp = (options: { listener?: Listener; afterAuth?: IEntryPointThrottle | null; resolves?: boolean } = {}) => {
  const steps: string[] = [];

  const canActivate = vi.fn(() => {
    steps.push('auth');

    return Promise.resolve(true);
  });

  const entryPoint: IEntryPoint = {
    listener: Listener.GATEWAY,
    authGuard: { canActivate },
    exceptionFilter: { catch: vi.fn() },
    throttles: { beforeAuth: BEFORE_AUTH, afterAuth: options.afterAuth === undefined ? AFTER_AUTH : options.afterAuth },
  };

  const spend = vi.fn((throttle: IEntryPointThrottle) => {
    steps.push(throttle.name);

    return Promise.resolve();
  });

  const resolver = { entryPointOf: vi.fn(() => (options.resolves === false ? undefined : entryPoint)) };

  const request: IEntryPointRequest & { method: string; originalUrl: string } = {
    listener: 'listener' in options ? options.listener : Listener.GATEWAY,
    method: 'GET',
    originalUrl: '/some/route?page=2',
  };

  const context = {
    getClass: () => ServedController,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;

  const guard = new EntryPointGuard(
    resolver as unknown as EntryPointResolverService,
    { spend } as unknown as EntryPointThrottleService
  );

  return { steps, entryPoint, canActivate, spend, request, check: () => guard.canActivate(context) };
};

describe('EntryPointGuard', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('checks the listener, spends the budget before auth, authenticates, then spends the one after', async () => {
    const { steps, entryPoint, request, check } = setUp();

    expect(await check()).toBe(true);
    expect(steps).toEqual(['before', 'auth', 'after']);
    expect(request.entryPoint).toBe(entryPoint);
  });

  it('spends only the one budget of an entry point with nothing to count after auth', async () => {
    const { steps, check } = setUp({ afterAuth: null });

    expect(await check()).toBe(true);
    expect(steps).toEqual(['before', 'auth']);
  });

  it.each([Listener.MANAGEMENT, undefined])(
    'answers a route on the %s listener 404 as an unknown path, before any budget or auth',
    async listener => {
      const { steps, request, check } = setUp({ listener });

      await expect(check()).rejects.toThrow(new NotFoundException('Cannot GET /some/route?page=2'));
      expect(steps).toEqual([]);
      expect(request.entryPoint).toBeUndefined();
    }
  );

  it('stops at a spent budget before authenticating, leaving the refusal to the entry point shape', async () => {
    const { steps, spend, entryPoint, request, check } = setUp();

    spend.mockRejectedValueOnce(new Error('spent'));

    await expect(check()).rejects.toThrow('spent');
    expect(steps).toEqual([]);
    expect(request.entryPoint).toBe(entryPoint);
  });

  it('spends nothing after auth for a caller auth refused', async () => {
    const { steps, canActivate, check } = setUp();

    canActivate.mockResolvedValueOnce(false);

    expect(await check()).toBe(false);
    expect(steps).toEqual(['before']);
  });

  it('carries a refusal from the entry point auth guard, leaving it to the entry point shape', async () => {
    const { steps, canActivate, entryPoint, request, check } = setUp();

    canActivate.mockRejectedValueOnce(new Error('refused'));

    await expect(check()).rejects.toThrow('refused');
    expect(steps).toEqual(['before']);
    expect(request.entryPoint).toBe(entryPoint);
  });

  it('fails a controller that resolves no entry point, logging it', async () => {
    const logged = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const { steps, request, check } = setUp({ resolves: false });

    await expect(check()).rejects.toThrow(InternalServerErrorException);
    expect(steps).toEqual([]);
    expect(request.entryPoint).toBeUndefined();
    expect(logged).toHaveBeenCalledWith({ controller: 'ServedController' }, expect.any(String));
  });
});
