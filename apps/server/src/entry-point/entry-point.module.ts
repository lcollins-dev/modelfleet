import { DynamicModule, Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, DiscoveryModule } from '@nestjs/core';
import { ThrottlerModule } from '@nestjs/throttler';

import { EntryPointGuard } from './guards/entry-point.guard';

import { EntryPointCheckService } from './entry-point-check.service';
import { EntryPointResolverService } from './entry-point-resolver.service';
import { EntryPointThrottleService } from './throttle/entry-point-throttle.service';

import { EntryPointOptions } from './entry-point';
import { EntryPointExceptionFilter } from './filters/entry-point-exception.filter';

/**
 * Enforces the entry point each controller declares. Nest has no module-scoped guard or filter, so the one guard and
 * the one filter are global and act on the declaration rather than being mounted per controller.
 */
@Module({})
export class EntryPointModule {
  static forRoot({ unrouted }: Pick<EntryPointOptions, 'unrouted'>): DynamicModule {
    return {
      module: EntryPointModule,

      // Only for the shared storage. Each budget's options go to the guard built for it.
      imports: [DiscoveryModule, ThrottlerModule.forRoot([])],
      providers: [
        { provide: EntryPointOptions, useValue: new EntryPointOptions(unrouted) },
        EntryPointThrottleService,
        EntryPointResolverService,
        EntryPointCheckService,
        { provide: APP_GUARD, useClass: EntryPointGuard },
        { provide: APP_FILTER, useClass: EntryPointExceptionFilter },
      ],
    };
  }
}
