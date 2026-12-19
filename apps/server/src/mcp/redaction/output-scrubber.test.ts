import { describe, expect, it, vi } from 'vitest';

import { BackendId, ENVIRONMENT_FIELD, EXTRA_FLAGS_FIELD } from '@libs/backends';
import { ConfigurationSource } from '@libs/dto';

import { ConfigService } from '@/config/config.service';
import { DeploymentService } from '@/core/deployment/deployment.service';

import { McpFormat } from '../common/mcp-format';
import { ConfigurationRedactor, REDACTED } from './configuration-redactor';
import { KnownSecrets } from './known-secrets';
import { OutputScrubber } from './output-scrubber';
import { buildDeployment } from '@/test/deployment.factory';

const ENV_SECRET = 'plain-env-secret-value';
const LONG_ENV_VALUE = 'Zq8vR2mN5kL1pX7w';
const FLAG_SECRET = 'flag-secret-value';
const SERVER_SECRET = 'server-signing-secret';
const JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U';

describe('OutputScrubber', () => {
  const scrubber = new OutputScrubber(
    { secretValues: [SERVER_SECRET] } as unknown as ConfigService,
    {
      resolveConfiguration: vi.fn().mockReturnValue({
        backend: BackendId.VLLM,
        configuration: {},
        entries: [
          {
            key: ENVIRONMENT_FIELD,
            value: { SERVICE_PASSWORD: ENV_SECRET, LOG_LEVEL: 'debug', WORKERS: '1', SESSION_SEED: LONG_ENV_VALUE },
            source: ConfigurationSource.DEPLOYMENT,
            modelled: true,
          },
          {
            key: EXTRA_FLAGS_FIELD,
            value: [`--api-key ${FLAG_SECRET}`],
            source: ConfigurationSource.DEPLOYMENT,
            modelled: true,
          },
        ],
      }),
    } as unknown as DeploymentService,
    new ConfigurationRedactor(new McpFormat())
  );
  const secrets = scrubber.knownSecretsOf(buildDeployment());

  it.each([
    [
      "non-default args: {'model': '/models/llama', 'hf_token': 'hf_abcdefghijklmnopqrstuvwxyz', 'api_key': ['k1', 'k2']}",
      `non-default args: {'model': '/models/llama', 'hf_token': '${REDACTED}', 'api_key': ${REDACTED}}`,
    ],
    [`connecting with ${ENV_SECRET} now`, `connecting with ${REDACTED} now`],
    [`seed ${LONG_ENV_VALUE} set`, `seed ${REDACTED} set`],
    [`started ${FLAG_SECRET}`, `started ${REDACTED}`],
    [`signing with ${SERVER_SECRET}`, `signing with ${REDACTED}`],
    ['fetching https://ada:hunter22@example.com/repo', `fetching https://${REDACTED}@example.com/repo`],
    ['cache at redis://:p4ss@localhost:6379', `cache at redis://${REDACTED}@localhost:6379`],
    ['Authorization: Bearer abc123def456ghi789', `Authorization: Bearer ${REDACTED}`],
    ['key sk-proj-abcdefghijklmnopqrstuv in use', `key ${REDACTED} in use`],
    ['cloned with ghp_abcdefghijklmnopqrstuvwxyz0123', `cloned with ${REDACTED}`],
    ['agent key mfk_aaaaaaaaaaaaaaaaaaaaaaaa_secret', `agent key ${REDACTED}`],
    [`token ${JWT}`, `token ${REDACTED}`],
    ['--api-key s3cret --port 8000', `--api-key ${REDACTED} --port 8000`],
    ['--hf-token=s3cret', `--hf-token=${REDACTED}`],
    ['API_KEY=x', `API_KEY=${REDACTED}`],
    ['{"password":"x","port":8000}', `{"password":"${REDACTED}","port":8000}`],
    ['Authorization: Basic dXNlcjpwYXNz', `Authorization: Basic ${REDACTED}`],
    ['"authorization": "Bearer abcdefghijklmnopqrstuvwx"', `"authorization": "${REDACTED}"`],
    ['Authorization: Bearer abcdefghijklmnopqrstuvwx', `Authorization: Bearer ${REDACTED}`],
    ['{"password": "pa\\"ss word"}', `{"password": "${REDACTED}"}`],
    [`{"private_key": "${'k'.repeat(600)}", "port": 1}`, `{"private_key": "${REDACTED}", "port": 1}`],
    ['password: "never closed', `password: "${REDACTED}`],
    ['DB_PASS=hunter2hunter2', `DB_PASS=${REDACTED}`],
    ['key AKIAABCDEFGHIJKLMNOP used', `key ${REDACTED} used`],
    ['cloned with github_pat_abc123', `cloned with ${REDACTED}`],
    ['key sk-ant-abcdefghijklmnopqrstu', `key ${REDACTED}`],
    ['pulled with hf_abcdefghijklmnopqrstuvwxyz', `pulled with ${REDACTED}`],
  ])('scrubs %j', (line, scrubbed) => {
    expect(scrubber.scrub(line, secrets)).toBe(scrubbed);
  });

  it.each([
    'max_num_batched_tokens=8192',
    'tokenizer: /models/llama',
    'workers 1 ready',
    'log level debug',
    'Basic configuration loaded',
    'served at https://example.com/v1',
    'print_info: EOS token        = 2',
    'bos_token_id=1, num_key_value_heads=8',
    "{'model': '/models/llama', 'description': 'it never closes",
  ])('leaves %j as written', line => {
    expect(scrubber.scrub(line, secrets)).toBe(line);
  });

  it('scrubs the whole of a known value that holds another', () => {
    const nested = new KnownSecrets(['abcd', 'xxabcdxx']);

    expect(scrubber.scrub('xxabcdxx', nested)).toBe(REDACTED);
  });

  it.each([
    ['a JWT start after every dash', 'eyJ-'],
    ['an OpenAI start after every dash', 'sk-'],
    ['a named value after every value', 'a=a'],
    ['an unclosed quote after every name', 'a:"'],
    ['a flag after every flag', '-a '],
  ])('scrubs a 64 KiB line of %s in linear time', (_case, unit) => {
    const line = unit.repeat(Math.ceil(65_536 / unit.length));
    const started = performance.now();

    scrubber.scrub(line, secrets);

    expect(performance.now() - started).toBeLessThan(100);
  });
});
