import { ExecutionContext, InternalServerErrorException, createParamDecorator } from '@nestjs/common';

import { IApiKeyRequest } from './api-key.guard';

import { ApiKey } from '@/core/api-key/entities/api-key.entity';

/** Reads what `ApiKeyGuard` hung on the request, so a route taking one must be on a controller of the gateway entry point. */
export const GetApiKey = createParamDecorator((_data, ctx: ExecutionContext): ApiKey => {
  const apiKey = ctx.switchToHttp().getRequest<IApiKeyRequest>().apiKey;

  if (apiKey === undefined) {
    throw new InternalServerErrorException();
  }

  return apiKey;
});
