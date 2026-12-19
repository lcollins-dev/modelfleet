import { Injectable } from '@nestjs/common';
import { seconds } from '@nestjs/throttler';

import { ApiKeyGuard, IApiKeyRequest } from './auth/api-key.guard';

import { ConfigService } from '@/config/config.service';

import { OpenAiErrorFilter } from './errors/openai-error.filter';
import { IEntryPoint, IEntryPointThrottles, Listener } from '@/entry-point/entry-point';

@Injectable()
export class GatewayEntryPointService implements IEntryPoint {
  readonly listener = Listener.GATEWAY;
  readonly exceptionFilter = new OpenAiErrorFilter();
  readonly throttles: IEntryPointThrottles;

  constructor(
    readonly authGuard: ApiKeyGuard,
    configService: ConfigService
  ) {
    this.throttles = {
      beforeAuth: {
        name: 'gateway-address',
        ttl: seconds(configService.gatewayRateLimitWindowSecs),
        limit: configService.gatewayRateLimitMaxRequestsPerAddress,
      },
      afterAuth: {
        name: 'gateway',
        ttl: seconds(configService.gatewayRateLimitWindowSecs),
        limit: configService.gatewayRateLimitMaxRequests,
        getTracker: (_request, context) =>
          `key:${context.switchToHttp().getRequest<IApiKeyRequest>().apiKey?.id ?? ''}`,
      },
    };
  }
}
