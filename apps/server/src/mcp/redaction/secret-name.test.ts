import { describe, expect, it } from 'vitest';

import { SecretName } from './secret-name';

describe('SecretName', () => {
  const secretName = new SecretName();

  it.each([
    'HFToken',
    'HF_TOKEN',
    'hf_token',
    'apitoken',
    'apiKey',
    '--api-key',
    '--api-keys',
    'API_TOKENS',
    'TOKEN2',
    'pwd',
    'passphrase',
    'cookie',
    'clientSecret',
    '--ssl-key-file',
    'Authorization',
    'DB_PASS',
  ])('reads %j as secret', name => {
    expect(secretName.matches(name)).toBe(true);
  });

  it.each([
    'maxTokens',
    '--max-num-batched-tokens',
    'tokenizer',
    '--tokenizer-mode',
    'threads',
    'LOG_LEVEL',
    'bos_token_id',
    'num_key_value_heads',
    'bypass',
    '',
  ])('reads %j as not secret', name => {
    expect(secretName.matches(name)).toBe(false);
  });
});
