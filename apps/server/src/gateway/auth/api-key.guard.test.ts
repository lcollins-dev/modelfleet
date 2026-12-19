import { ExecutionContext, HttpStatus } from '@nestjs/common';
import { Mock, beforeEach, describe, expect, it, vi } from 'vitest';

import { OpenAiError, OpenAiErrorType } from '@libs/backends/openai';
import { ApiKeyType } from '@libs/dto';

import { ApiKeyGuard } from './api-key.guard';

import { ApiKey } from '@/core/api-key/entities/api-key.entity';

import { ApiKeyService, IApiKeyRequirement } from '@/core/api-key/api-key.service';

import { OpenAiHttpException } from '../errors/openai-http.exception';

const buildContext = (headers: Record<string, string | undefined>) => {
  const req = { headers };

  return {
    context: {
      switchToHttp: () => ({ getRequest: () => req }),
    } as unknown as ExecutionContext,
    req,
  };
};

describe('ApiKeyGuard', () => {
  let apiKeyService: { verifyAuthorization: Mock<ApiKeyService['verifyAuthorization']> };
  let apiKeyGuard: ApiKeyGuard;
  let apiKey: ApiKey;

  beforeEach(() => {
    apiKey = new ApiKey({
      keyId: 'a'.repeat(24),
      name: 'Chat app',
      type: ApiKeyType.INFERENCE,
      secretHash: 'hash',
      userId: 7,
    });
    apiKeyService = { verifyAuthorization: vi.fn<ApiKeyService['verifyAuthorization']>().mockResolvedValue(apiKey) };
    apiKeyGuard = new ApiKeyGuard(apiKeyService as unknown as ApiKeyService);
  });

  it('hangs the verified key on the request', async () => {
    const { context, req } = buildContext({ authorization: 'Bearer mfk_token' });

    expect(await apiKeyGuard.canActivate(context)).toBe(true);
    expect(req).toHaveProperty('apiKey', apiKey);
    expect(apiKeyService.verifyAuthorization).toHaveBeenCalledWith('Bearer mfk_token', {
      types: [ApiKeyType.INFERENCE],
    });
  });

  it('refuses a key the service rejects', async () => {
    apiKeyService.verifyAuthorization.mockResolvedValue(null);
    const { context, req } = buildContext({ authorization: 'Bearer mfk_token' });

    await expect(apiKeyGuard.canActivate(context)).rejects.toThrow(OpenAiHttpException);
    expect(req).not.toHaveProperty('apiKey');
  });

  it('answers 401 in OpenAI error form rather than the management API shape', async () => {
    apiKeyService.verifyAuthorization.mockResolvedValue(null);
    const { context } = buildContext({ authorization: 'Bearer mfk_token' });

    const thrown = await apiKeyGuard.canActivate(context).catch((error: unknown) => error);

    expect(thrown).toBeInstanceOf(OpenAiHttpException);

    const exception = thrown as OpenAiHttpException;
    const body = exception.getResponse() as OpenAiError;

    expect(exception.getStatus()).toBe(HttpStatus.UNAUTHORIZED);
    expect(body.error.type).toBe(OpenAiErrorType.AUTHENTICATION);
    expect(body.error.code).toBe('invalid_api_key');
    expect(body.error.param).toBeNull();
    expect(body).not.toHaveProperty('statusCode');
    expect(body).not.toHaveProperty('message');
  });

  it('gives one refusal whatever the cause, so keys cannot be probed', async () => {
    apiKeyService.verifyAuthorization.mockResolvedValue(null);

    const unknown = await apiKeyGuard
      .canActivate(buildContext({ authorization: 'Bearer mfk_unknown' }).context)
      .catch((error: unknown) => (error as OpenAiHttpException).getResponse());
    const missing = await apiKeyGuard
      .canActivate(buildContext({}).context)
      .catch((error: unknown) => (error as OpenAiHttpException).getResponse());

    expect(unknown).toEqual(missing);
  });

  it('refuses a fleet-read key exactly as it refuses an unknown key', async () => {
    const fleetReadKey = new ApiKey({
      keyId: 'b'.repeat(24),
      name: 'MCP agent',
      type: ApiKeyType.FLEET_READ,
      secretHash: 'hash',
      userId: 7,
    });

    apiKeyService.verifyAuthorization.mockImplementation((header, requirement: IApiKeyRequirement) =>
      Promise.resolve(
        header === 'Bearer mfk_fleet' && requirement.types.includes(fleetReadKey.type) ? fleetReadKey : null
      )
    );

    const fleetRead = await apiKeyGuard
      .canActivate(buildContext({ authorization: 'Bearer mfk_fleet' }).context)
      .catch((error: unknown) => error);
    const unknown = await apiKeyGuard
      .canActivate(buildContext({ authorization: 'Bearer mfk_unknown' }).context)
      .catch((error: unknown) => error);

    expect(fleetRead).toBeInstanceOf(OpenAiHttpException);
    expect((fleetRead as OpenAiHttpException).getStatus()).toBe(HttpStatus.UNAUTHORIZED);
    expect((fleetRead as OpenAiHttpException).getResponse()).toEqual((unknown as OpenAiHttpException).getResponse());
  });
});
