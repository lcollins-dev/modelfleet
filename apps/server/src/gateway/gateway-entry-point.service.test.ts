import { ExecutionContext } from '@nestjs/common';
import { describe, expect, it } from 'vitest';

import { ApiKeyGuard } from './auth/api-key.guard';

import { GatewayEntryPointService } from './gateway-entry-point.service';
import { ConfigService } from '@/config/config.service';

import { OpenAiErrorFilter } from './errors/openai-error.filter';
import { Listener } from '@/entry-point/entry-point';

const contextFor = (request: object): ExecutionContext =>
  ({ switchToHttp: () => ({ getRequest: () => request }) }) as unknown as ExecutionContext;

describe('GatewayEntryPointService', () => {
  const authGuard = {} as ApiKeyGuard;
  const entryPoint = new GatewayEntryPointService(authGuard, {
    gatewayRateLimitWindowSecs: 30,
    gatewayRateLimitMaxRequestsPerAddress: 50,
    gatewayRateLimitMaxRequests: 20,
  } as ConfigService);

  it('serves the gateway listener behind the inference key guard, in the OpenAI error shape', () => {
    expect(entryPoint.listener).toBe(Listener.GATEWAY);
    expect(entryPoint.authGuard).toBe(authGuard);
    expect(entryPoint.exceptionFilter).toBeInstanceOf(OpenAiErrorFilter);
  });

  it('counts each address before auth and each verified key after it', async () => {
    const { beforeAuth, afterAuth } = entryPoint.throttles;

    expect(beforeAuth).toEqual({ name: 'gateway-address', ttl: 30_000, limit: 50 });
    expect(afterAuth).toMatchObject({ name: 'gateway', ttl: 30_000, limit: 20 });
    expect(await afterAuth?.getTracker?.({}, contextFor({ apiKey: { id: 7 } }))).toBe('key:7');
  });
});
