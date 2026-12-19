import { ExecutionContext } from '@nestjs/common';
import { ThrottlerLimitDetail, seconds } from '@nestjs/throttler';
import { describe, expect, it } from 'vitest';

import { McpThrottleRefusal } from './mcp-throttle-refusal';

const detail = (timeToBlockExpire: number): ThrottlerLimitDetail => ({
  ttl: seconds(60),
  limit: 60,
  key: 'key',
  tracker: 'mcp-key:21',
  totalHits: 61,
  timeToExpire: timeToBlockExpire,
  isBlocked: true,
  timeToBlockExpire,
});

describe('McpThrottleRefusal', () => {
  const refusal = new McpThrottleRefusal('Each key');

  it('says the limit and how long to wait', () => {
    expect(refusal.message({} as ExecutionContext, detail(42))).toBe(
      'Too many requests. Each key can make 60 requests every 60 seconds. Retry in 42 seconds.'
    );
  });

  it('never asks the agent to wait no time at all', () => {
    expect(refusal.message({} as ExecutionContext, detail(0))).toContain('Retry in 1 second.');
  });
});
