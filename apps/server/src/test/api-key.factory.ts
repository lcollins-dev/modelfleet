import { ApiKeyType } from '@libs/dto';

import { ApiKey } from '@/core/api-key/entities/api-key.entity';

export const TEST_API_KEY_ID = 21;
export const TEST_API_KEY_OWNER_ID = 7;

/** Builds a fleet-read key as a row read back from the database, generated columns included. */
export const buildApiKey = (overrides: Partial<ApiKey> = {}): ApiKey => {
  const apiKey = new ApiKey({
    keyId: 'a'.repeat(24),
    name: 'Claude Code',
    type: ApiKeyType.FLEET_READ,
    secretHash: 'b'.repeat(64),
    userId: TEST_API_KEY_OWNER_ID,
  });

  apiKey.id = TEST_API_KEY_ID;
  apiKey.createdDate = new Date('2026-08-20T09:00:00Z');

  Object.assign(apiKey, overrides);

  return apiKey;
};
