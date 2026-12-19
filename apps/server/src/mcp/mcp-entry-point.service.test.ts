import { ExecutionContext } from '@nestjs/common';
import { ThrottlerLimitDetail } from '@nestjs/throttler';
import { describe, expect, it } from 'vitest';

import { McpKeyGuard } from './auth/mcp-key.guard';

import { McpEntryPointService } from './mcp-entry-point.service';
import { ConfigService } from '@/config/config.service';

import { McpErrorFilter } from './errors/mcp-error.filter';
import { IEntryPointThrottle, Listener } from '@/entry-point/entry-point';

const contextFor = (request: object): ExecutionContext =>
  ({ switchToHttp: () => ({ getRequest: () => request }) }) as unknown as ExecutionContext;

const DETAIL = { ttl: 60_000, limit: 10, timeToBlockExpire: 5 } as ThrottlerLimitDetail;

describe('McpEntryPointService', () => {
  const authGuard = {} as McpKeyGuard;
  const entryPoint = new McpEntryPointService(authGuard, {
    mcpRateLimitWindowSecs: 60,
    mcpRateLimitMaxRequestsPerAddress: 120,
    mcpRateLimitMaxRequests: 10,
  } as ConfigService);

  it('serves the management listener behind the fleet-read key guard, in the JSON-RPC error shape', () => {
    expect(entryPoint.listener).toBe(Listener.MANAGEMENT);
    expect(entryPoint.authGuard).toBe(authGuard);
    expect(entryPoint.exceptionFilter).toBeInstanceOf(McpErrorFilter);
  });

  it('counts each address before auth and each verified key after it', async () => {
    const { beforeAuth, afterAuth } = entryPoint.throttles;

    expect(beforeAuth).toMatchObject({ name: 'mcp-address', ttl: 60_000, limit: 120 });
    expect(afterAuth).toMatchObject({ name: 'mcp', ttl: 60_000, limit: 10 });
    expect(await afterAuth?.getTracker?.({}, contextFor({ mcpApiKey: { id: 7 } }))).toBe('mcp-key:7');
  });

  it('names what each budget counts in its refusal', () => {
    const context = contextFor({});
    const { beforeAuth, afterAuth } = entryPoint.throttles;
    const wordsOf = (errorMessage: IEntryPointThrottle['errorMessage']) =>
      typeof errorMessage === 'function' ? errorMessage(context, DETAIL) : errorMessage;

    expect(wordsOf(beforeAuth.errorMessage)).toContain('Each address can make 10 requests');
    expect(wordsOf(afterAuth?.errorMessage)).toContain('Each key can make 10 requests');
  });
});
