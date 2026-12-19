import { Injectable } from '@nestjs/common';
import { seconds } from '@nestjs/throttler';

import { AuthGuard } from './v1/user/guards/auth.guard';
import { ExtendedBaseExceptionFilter } from '@/common/interceptors/ExtendedBaseExceptionFilter';

import { ConfigService } from '@/config/config.service';

import { IEntryPoint, IEntryPointThrottles, Listener } from '@/entry-point/entry-point';

@Injectable()
export class ApiEntryPointService implements IEntryPoint {
  readonly listener = Listener.MANAGEMENT;
  readonly throttles: IEntryPointThrottles;

  constructor(
    readonly authGuard: AuthGuard,
    readonly exceptionFilter: ExtendedBaseExceptionFilter,
    configService: ConfigService
  ) {
    this.throttles = {
      beforeAuth: {
        name: 'default',
        ttl: seconds(configService.rateLimitWindowSecs),
        limit: configService.rateLimitMaxRequests,
      },
      afterAuth: null,
    };
  }
}
