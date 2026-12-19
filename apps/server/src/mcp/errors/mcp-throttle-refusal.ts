import { ExecutionContext } from '@nestjs/common';
import { ThrottlerLimitDetail } from '@nestjs/throttler';

const MS_PER_SECOND = 1000;

export type ThrottleLimit = Pick<ThrottlerLimitDetail, 'ttl' | 'limit' | 'timeToBlockExpire'>;

export class McpThrottleRefusal {
  constructor(private readonly counted: string) {}

  readonly message = (_context: ExecutionContext, detail: ThrottlerLimitDetail): string => this.describe(detail);

  /** `ttl` is in milliseconds and `timeToBlockExpire` in seconds, as the throttler's storage answers them. */
  describe(detail: ThrottleLimit): string {
    const windowSecs = Math.round(detail.ttl / MS_PER_SECOND);
    const wait = Math.max(detail.timeToBlockExpire, 1);

    return (
      `Too many requests. ${this.counted} can make ${detail.limit} requests every ${this.seconds(windowSecs)}. ` +
      `Retry in ${this.seconds(wait)}.`
    );
  }

  private seconds(count: number): string {
    return count === 1 ? '1 second' : `${count} seconds`;
  }
}
