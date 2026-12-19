import { describe, expect, it } from 'vitest';

import { AuthGuard } from './v1/user/guards/auth.guard';
import { ExtendedBaseExceptionFilter } from '@/common/interceptors/ExtendedBaseExceptionFilter';

import { ApiEntryPointService } from './api-entry-point.service';
import { ConfigService } from '@/config/config.service';

import { Listener } from '@/entry-point/entry-point';

describe('ApiEntryPointService', () => {
  const authGuard = {} as AuthGuard;
  const exceptionFilter = new ExtendedBaseExceptionFilter();
  const entryPoint = new ApiEntryPointService(authGuard, exceptionFilter, {
    rateLimitWindowSecs: 60,
    rateLimitMaxRequests: 300,
  } as ConfigService);

  it('serves the management listener behind the session guard, in the base error shape', () => {
    expect(entryPoint.listener).toBe(Listener.MANAGEMENT);
    expect(entryPoint.authGuard).toBe(authGuard);
    expect(entryPoint.exceptionFilter).toBe(exceptionFilter);
  });

  it('counts each address against the default budget alone', () => {
    expect(entryPoint.throttles).toEqual({
      beforeAuth: { name: 'default', ttl: 60_000, limit: 300 },
      afterAuth: null,
    });
  });
});
