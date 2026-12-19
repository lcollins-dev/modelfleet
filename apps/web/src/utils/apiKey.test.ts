import { describe, expect, it } from 'vitest';

import { ApiKeyType } from '@libs/dto';

import { formatApiKeyType } from './apiKey';

describe('formatApiKeyType', () => {
  it('names each fleet key for what an operator uses it for', () => {
    expect(formatApiKeyType(ApiKeyType.FLEET_READ)).toBe('Agent read access');
    expect(formatApiKeyType(ApiKeyType.FLEET_WRITE)).toBe('Agent write access');
  });

  it('gives every type a label', () => {
    for (const type of Object.values(ApiKeyType)) {
      expect(formatApiKeyType(type)).toBeTruthy();
    }
  });
});
