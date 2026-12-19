import { Injectable } from '@nestjs/common';
import { seconds } from '@nestjs/throttler';

import { IMcpKeyRequest, McpKeyGuard } from './auth/mcp-key.guard';

import { ConfigService } from '@/config/config.service';

import { McpErrorFilter } from './errors/mcp-error.filter';
import { McpThrottleRefusal } from './errors/mcp-throttle-refusal';
import { IEntryPoint, IEntryPointThrottles, Listener } from '@/entry-point/entry-point';

@Injectable()
export class McpEntryPointService implements IEntryPoint {
  readonly listener = Listener.MANAGEMENT;
  readonly exceptionFilter = new McpErrorFilter();
  readonly throttles: IEntryPointThrottles;

  constructor(
    readonly authGuard: McpKeyGuard,
    configService: ConfigService
  ) {
    this.throttles = {
      beforeAuth: {
        name: 'mcp-address',
        ttl: seconds(configService.mcpRateLimitWindowSecs),
        limit: configService.mcpRateLimitMaxRequestsPerAddress,
        errorMessage: new McpThrottleRefusal('Each address').message,
      },
      afterAuth: {
        name: 'mcp',
        ttl: seconds(configService.mcpRateLimitWindowSecs),
        limit: configService.mcpRateLimitMaxRequests,
        getTracker: (_request, context) =>
          `mcp-key:${context.switchToHttp().getRequest<IMcpKeyRequest>().mcpApiKey?.id ?? ''}`,
        errorMessage: new McpThrottleRefusal('Each key').message,
      },
    };
  }
}
