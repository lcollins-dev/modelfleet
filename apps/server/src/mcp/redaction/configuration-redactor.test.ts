import { describe, expect, it } from 'vitest';

import {
  BackendFieldType,
  BackendId,
  ENVIRONMENT_FIELD,
  EXTRA_FLAGS_FIELD,
  backendField,
  declarationFor,
} from '@libs/backends';
import { ConfigurationSource } from '@libs/dto';

import { McpFormat } from '../common/mcp-format';
import { REDACTED, ConfigurationRedactor } from './configuration-redactor';

const SENTINEL = 'hf_sentinel_secret_value';

describe('ConfigurationRedactor', () => {
  const redactor = new ConfigurationRedactor(new McpFormat());

  it('reads the environment and extra flags from the fields the backend declares with those kinds', () => {
    const declaration = declarationFor(BackendId.LLAMA_CPP);

    expect(backendField(declaration, ENVIRONMENT_FIELD)?.type).toBe(BackendFieldType.ENVIRONMENT);
    expect(backendField(declaration, EXTRA_FLAGS_FIELD)?.type).toBe(BackendFieldType.FLAGS);
  });

  it('keeps every environment variable name and withholds every value, in the deployment and its preset', () => {
    const { entries } = redactor.entries(BackendId.LLAMA_CPP, [
      {
        key: ENVIRONMENT_FIELD,
        value: { HF_TOKEN: SENTINEL, LOG_LEVEL: 'debug', UNSET_BY_DEPLOYMENT: null },
        presetValue: { HF_TOKEN: SENTINEL },
        source: ConfigurationSource.DEPLOYMENT,
        modelled: true,
      },
    ]);

    expect(entries[0]).toEqual({
      key: ENVIRONMENT_FIELD,
      value: { HF_TOKEN: REDACTED, LOG_LEVEL: REDACTED, UNSET_BY_DEPLOYMENT: null },
      presetValue: { HF_TOKEN: REDACTED },
      source: ConfigurationSource.DEPLOYMENT,
    });
  });

  it.each([
    [`--api-key ${SENTINEL}`, `--api-key ${REDACTED}`],
    [`--hf-token=${SENTINEL}`, `--hf-token=${REDACTED}`],
    [`--api-key "${SENTINEL} with spaces"`, `--api-key ${REDACTED}`],
    [`--ctx-size 4096 --ssl-key-file ${SENTINEL}`, `--ctx-size 4096 --ssl-key-file ${REDACTED}`],
    [`--api-key --${SENTINEL}`, `--api-key ${REDACTED}`],
    ['--max-num-batched-tokens 8192', '--max-num-batched-tokens 8192'],
    ['--tokenizer-mode auto', '--tokenizer-mode auto'],
    [`--chat-template "a b"  --alias 'it''s'`, `--chat-template "a b"  --alias 'it''s'`],
    [
      `--api-key ${SENTINEL} --chat-template "a b" --alias ''`,
      `--api-key ${REDACTED} --chat-template "a b" --alias ""`,
    ],
    [`--api-key ${SENTINEL} --system 'say "hi" then'`, `--api-key ${REDACTED} --system 'say "hi" then'`],
  ])('writes the extra flag %j as %j', (flag, written) => {
    const { entries } = redactor.document(BackendId.LLAMA_CPP, { [EXTRA_FLAGS_FIELD]: [flag] });

    expect(entries[0].value).toEqual([written]);
  });

  it('withholds any key whose name looks secret, however deep, and keeps the rest', () => {
    const { entries } = redactor.document(BackendId.LLAMA_CPP, {
      threads: 8,
      hfToken: SENTINEL,
      unmodelled: { nested: { password: SENTINEL, port: 8080, apiKey: 83749201, useAuth: true } },
      imageMaxTokens: 1024,
    });

    expect(entries).toEqual([
      { key: 'threads', value: 8 },
      { key: 'hfToken', value: REDACTED },
      { key: 'unmodelled', value: { nested: { password: REDACTED, port: 8080, apiKey: REDACTED, useAuth: true } } },
      { key: 'imageMaxTokens', value: 1024 },
    ]);
  });

  it('never returns the sentinel, wherever a document hides it', () => {
    const configuration = redactor.document(BackendId.VLLM, {
      [ENVIRONMENT_FIELD]: { HUGGING_FACE_HUB_TOKEN: SENTINEL },
      [EXTRA_FLAGS_FIELD]: [`--api-key=${SENTINEL}`, `--hf-token ${SENTINEL}`],
      credentials: [SENTINEL],
      apiKey: SENTINEL,
    });

    expect(JSON.stringify(configuration)).not.toContain(SENTINEL);
  });

  it('cuts long values, long lists and long documents to a size an agent can read', () => {
    const document = Object.fromEntries(
      Array.from({ length: 400 }, (_unused, index) => [
        `unmodelled${index}`,
        ['x'.repeat(5000), ...Array.from({ length: 100 }, () => 1)],
      ])
    );

    const configuration = redactor.document(BackendId.LLAMA_CPP, document);

    expect(configuration.entriesOmitted).toBeGreaterThan(0);
    expect(JSON.stringify(configuration).length).toBeLessThan(45_000);
  });

  it('marks each value it cuts short, and only those', () => {
    const { entries } = redactor.entries(BackendId.LLAMA_CPP, [
      { key: 'chatTemplate', value: 'x'.repeat(500), source: ConfigurationSource.DEPLOYMENT, modelled: false },
      {
        key: 'stops',
        value: ['short'],
        source: ConfigurationSource.DEPLOYMENT,
        presetValue: Array.from({ length: 60 }, (_unused, index) => `stop${index}`),
        modelled: false,
      },
      { key: 'nested', value: { kept: 1, long: 'y'.repeat(500) }, source: ConfigurationSource.PRESET, modelled: false },
      {
        key: EXTRA_FLAGS_FIELD,
        value: ['--jinja', `--chat-template ${'z'.repeat(500)}`],
        source: ConfigurationSource.PRESET,
        modelled: true,
      },
      {
        key: 'members',
        value: Object.fromEntries(Array.from({ length: 60 }, (_unused, index) => [`m${index}`, index])),
        source: ConfigurationSource.PRESET,
        modelled: false,
      },
      { key: 'threads', value: 8, source: ConfigurationSource.PRESET, modelled: true },
    ]);

    expect(entries.map(entry => [entry.key, entry.shortened, entry.presetValueShortened])).toEqual([
      ['chatTemplate', true, undefined],
      ['stops', undefined, true],
      ['nested', true, undefined],
      [EXTRA_FLAGS_FIELD, true, undefined],
      ['members', true, undefined],
      ['threads', undefined, undefined],
    ]);
  });

  it('marks an entry answered as its cut JSON', () => {
    const { entries } = redactor.document(BackendId.LLAMA_CPP, {
      wide: Object.fromEntries(Array.from({ length: 40 }, (_unused, index) => [`member${index}`, 'v'.repeat(100)])),
    });

    expect(typeof entries[0].value).toBe('string');
    expect(entries[0].shortened).toBe(true);
  });

  it('marks a value shown whole as JSON text, where its preset value makes the entry too long', () => {
    const list = Array.from({ length: 9 }, () => 'v'.repeat(105));
    const { entries } = redactor.entries(BackendId.LLAMA_CPP, [
      { key: 'stops', value: list, presetValue: list, source: ConfigurationSource.DEPLOYMENT, modelled: false },
    ]);

    expect(entries[0]).toMatchObject({ value: JSON.stringify(list), shortened: true, presetValueShortened: true });
  });

  it('withholds an extra flags value that is not a list', () => {
    const { entries } = redactor.document(BackendId.LLAMA_CPP, { [EXTRA_FLAGS_FIELD]: `--api-key ${SENTINEL}` });

    expect(entries[0].value).toBe(REDACTED);
  });

  it('names every value it withholds, and whether a secret-looking name held it', () => {
    const withheld = redactor.withheldValues(BackendId.LLAMA_CPP, [
      {
        key: ENVIRONMENT_FIELD,
        value: { HF_TOKEN: 'hf-value', LOG_LEVEL: 'debug', UNSET: null },
        presetValue: { HF_TOKEN: 'preset-value' },
        source: ConfigurationSource.DEPLOYMENT,
        modelled: true,
      },
      {
        key: EXTRA_FLAGS_FIELD,
        value: ['--api-key flag-value --ctx-size 4096', '--hf-token=equals-value'],
        source: ConfigurationSource.DEPLOYMENT,
        modelled: true,
      },
      {
        key: 'unmodelled',
        value: { nested: { password: 'nested-value', pin: 1234, apiKey: 83749201, host: 'localhost' } },
        source: ConfigurationSource.DEPLOYMENT,
        modelled: false,
      },
      {
        key: 'credentials',
        value: ['list-value'],
        source: ConfigurationSource.DEPLOYMENT,
        modelled: false,
      },
    ]);

    expect(withheld).toEqual([
      { value: 'hf-value', secretName: true },
      { value: 'debug', secretName: false },
      { value: 'preset-value', secretName: true },
      { value: 'flag-value', secretName: true },
      { value: 'equals-value', secretName: true },
      { value: 'nested-value', secretName: true },
      { value: '83749201', secretName: true },
      { value: 'list-value', secretName: true },
    ]);
  });
});
