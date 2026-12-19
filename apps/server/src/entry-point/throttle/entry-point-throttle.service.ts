import { ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { InjectThrottlerStorage, ThrottlerGuard, ThrottlerStorage } from '@nestjs/throttler';

import { IEntryPointThrottle } from '../entry-point';

@Injectable()
export class EntryPointThrottleService {
  private readonly guards = new Map<IEntryPointThrottle, ThrottlerGuard>();

  constructor(
    @InjectThrottlerStorage() private readonly storage: ThrottlerStorage,
    private readonly reflector: Reflector
  ) {}

  /** Call before `spend`. Nest does not manage a guard built here, so this runs its `onModuleInit`. */
  async prepare(throttle: IEntryPointThrottle): Promise<void> {
    if (this.guards.has(throttle)) {
      return;
    }

    const { errorMessage, ...throttler } = throttle;
    const guard = new ThrottlerGuard({ throttlers: [throttler], errorMessage }, this.storage, this.reflector);

    await guard.onModuleInit();

    this.guards.set(throttle, guard);
  }

  /** Throws a `ThrottlerException` once the budget is spent. */
  async spend(throttle: IEntryPointThrottle, context: ExecutionContext): Promise<void> {
    const guard = this.guards.get(throttle);

    if (guard === undefined) {
      throw new Error(`The ${throttle.name} budget was never prepared`);
    }

    await guard.canActivate(context);
  }
}
