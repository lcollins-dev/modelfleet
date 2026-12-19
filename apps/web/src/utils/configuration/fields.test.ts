import { describe, expect, it } from 'vitest';

import { BackendField, BackendFieldType } from '@libs/backends';
import type { ConfigurationValue } from '@libs/dto';

import { ConfigurationFormValue, FIELD_CONTROLS } from './controls';
import {
  describeConfigurationValue,
  describeDefault,
  describeImageDefault,
  readFieldValues,
  tidyListText,
  writeFieldValues,
} from './fields';

const field = (overrides: Partial<BackendField>): BackendField =>
  ({
    name: 'threads',
    label: 'Threads',
    description: 'Threads used for generation.',
    group: 'cpu',
    type: BackendFieldType.INTEGER,
    ...overrides,
  }) as BackendField;

const read = (type: BackendFieldType, value: ConfigurationValue) =>
  readFieldValues([field({ type })], { threads: value }).threads;

const write = (type: BackendFieldType, value: ConfigurationFormValue) =>
  writeFieldValues([field({ type })], { threads: value }).threads;

const FINGERPRINT = 'a'.repeat(64);

describe('readFieldValues', () => {
  it('reads a number straight through', () => {
    expect(read(BackendFieldType.INTEGER, 16)).toBe(16);
  });

  it('reads a model reference as the fingerprint the document holds', () => {
    expect(read(BackendFieldType.MODEL_REFERENCE, FINGERPRINT)).toBe(FINGERPRINT);
  });

  it('reads a number list as the text its control holds', () => {
    expect(read(BackendFieldType.NUMBER_LIST, [0.6, 0.4])).toBe('0.6, 0.4');
  });

  it('reads a text list one entry per line', () => {
    expect(read(BackendFieldType.TEXT_LIST, ['--mlock', '--no-mmap'])).toBe('--mlock\n--no-mmap');
  });

  it('reads a key the document does not hold as an empty control', () => {
    expect(readFieldValues([field({ type: BackendFieldType.BOOLEAN })], {}).threads).toBeNull();
  });

  it('reads a value of the wrong type as an empty control', () => {
    expect(read(BackendFieldType.INTEGER, 'sixteen')).toBeNull();
  });

  it('reads an environment one NAME=value per line', () => {
    expect(read(BackendFieldType.ENVIRONMENT, { HF_TOKEN: 'secret', DEBUG: '1' })).toBe('HF_TOKEN=secret\nDEBUG=1');
  });

  it('reads an unquoted environment value as its YAML scalar, so saving keeps its text rather than a display label', () => {
    const text = read(BackendFieldType.ENVIRONMENT, { DEBUG: true, PORT: 8080 });

    expect(text).toBe('DEBUG=true\nPORT=8080');
    expect(write(BackendFieldType.ENVIRONMENT, text)).toEqual({ DEBUG: 'true', PORT: '8080' });
  });

  it('reads every declared field, so the form holds a control for each', () => {
    const fields = [field({ name: 'threads' }), field({ name: 'parallel' })];

    expect(Object.keys(readFieldValues(fields, { threads: 16 }))).toEqual(['threads', 'parallel']);
  });
});

describe('writeFieldValues', () => {
  it('writes an empty control as no key at all', () => {
    expect(write(BackendFieldType.INTEGER, null)).toBeUndefined();
  });

  it('writes an empty text control as no key at all', () => {
    expect(write(BackendFieldType.TEXT, '')).toBeUndefined();
  });

  it('writes a model reference as the fingerprint, and an empty picker as no key at all', () => {
    expect(write(BackendFieldType.MODEL_REFERENCE, FINGERPRINT)).toBe(FINGERPRINT);
    expect(write(BackendFieldType.MODEL_REFERENCE, null)).toBeUndefined();
  });

  it('writes false rather than dropping the key', () => {
    expect(write(BackendFieldType.BOOLEAN, false)).toBe(false);
  });

  it('writes a cleared number list as no key at all', () => {
    expect(write(BackendFieldType.NUMBER_LIST, '')).toBeUndefined();
  });

  it('writes a cleared text list as no key at all', () => {
    expect(write(BackendFieldType.TEXT_LIST, '  \n  ')).toBeUndefined();
  });

  it('splits a number list on commas and whitespace alike', () => {
    expect(write(BackendFieldType.NUMBER_LIST, '0.6, 0.4 0.2')).toEqual([0.6, 0.4, 0.2]);
  });

  it('carries a non-numeric list entry through as text', () => {
    expect(write(BackendFieldType.NUMBER_LIST, '0.6, half')).toEqual([0.6, 'half']);
  });

  it('splits a text list on lines and drops the blank ones', () => {
    expect(write(BackendFieldType.TEXT_LIST, '--mlock\n\n  --no-mmap  ')).toEqual(['--mlock', '--no-mmap']);
  });

  it('writes each NAME=value line as a variable, splitting at the first =', () => {
    expect(write(BackendFieldType.ENVIRONMENT, 'HF_TOKEN=a=b\n\n EMPTY= \nOMP_NUM_THREADS=8')).toEqual({
      HF_TOKEN: 'a=b',
      EMPTY: '',
      OMP_NUM_THREADS: '8',
    });
  });

  it('writes a bare name as null, which unsets the variable the preset sets, and reads it back the same', () => {
    expect(write(BackendFieldType.ENVIRONMENT, ' HF_TOKEN \nEMPTY=')).toEqual({ HF_TOKEN: null, EMPTY: '' });
    expect(read(BackendFieldType.ENVIRONMENT, { HF_TOKEN: null, EMPTY: '' })).toBe('HF_TOKEN\nEMPTY=');
  });

  it('trims the space around a variable name and its =', () => {
    expect(write(BackendFieldType.ENVIRONMENT, 'FOO = bar\nBAZ\t=\tqux')).toEqual({ FOO: 'bar', BAZ: 'qux' });
  });

  it('writes a cleared environment as no key at all', () => {
    expect(write(BackendFieldType.ENVIRONMENT, '  \n')).toBeUndefined();
  });

  it('names a field the form holds no value for, so the key leaves the document', () => {
    expect(writeFieldValues([field({ name: 'threads' })], {})).toEqual({ threads: undefined });
  });
});

describe('device fields', () => {
  const projector = field({ type: BackendFieldType.DEVICE });
  const draft = field({ type: BackendFieldType.DEVICE, hostName: 'none' });

  it('reads and writes a GPU position, and RAM as the stored host value', () => {
    expect(read(BackendFieldType.DEVICE, 1)).toBe(1);
    expect(read(BackendFieldType.DEVICE, 'host')).toBe('host');
    expect(read(BackendFieldType.DEVICE, 'CUDA1')).toBeNull();
    expect(write(BackendFieldType.DEVICE, 0)).toBe(0);
    expect(write(BackendFieldType.DEVICE, 'host')).toBe('host');
  });

  it('offers GPU positions from 0, and RAM only where the backend can keep the work there', () => {
    const control = FIELD_CONTROLS.of(draft);
    const draftOptions = control.options?.(draft) ?? [];
    const projectorOptions = FIELD_CONTROLS.of(projector).options?.(projector) ?? [];

    expect(projectorOptions.map(option => option.label)).not.toContain('RAM');
    expect(draftOptions.slice(0, 2)).toEqual([
      { label: 'GPU 0', value: '0' },
      { label: 'GPU 1', value: '1' },
    ]);
    expect(draftOptions.at(-1)).toEqual({ label: 'RAM', value: 'host' });
    expect(control.optionValue(control.selectedOption(2))).toBe(2);
    expect(control.optionValue('host')).toBe('host');
  });
});

describe('tidyListText', () => {
  const numberList = field({ type: BackendFieldType.NUMBER_LIST });
  const textList = field({ type: BackendFieldType.TEXT_LIST });

  it('rewrites a number list as the list it saves', () => {
    expect(tidyListText(numberList, '0.9,1 ,1')).toBe('0.9, 1, 1');
  });

  it('settles a half-typed number list on the numbers it holds so far', () => {
    expect(tidyListText(numberList, '0.')).toBe('0');
    expect(tidyListText(numberList, '1,')).toBe('1');
    expect(tidyListText(numberList, '1, ')).toBe('1');
  });

  it('drops the blank lines and padding from a text list', () => {
    expect(tidyListText(textList, '--mlock\n\n  --no-mmap  \n')).toBe('--mlock\n--no-mmap');
  });

  it('reads an empty control as no value at all', () => {
    expect(tidyListText(numberList, '')).toBeNull();
    expect(tidyListText(numberList, null)).toBeNull();
    expect(tidyListText(textList, '  \n  ')).toBeNull();
  });
});

describe('describeDefault', () => {
  it('names the declared default', () => {
    expect(describeDefault(field({ type: BackendFieldType.INTEGER, default: 2048 }))).toBe('2048');
  });

  it("says a model reference has no default, since a fingerprint is one fleet's own", () => {
    expect(describeDefault(field({ type: BackendFieldType.MODEL_REFERENCE }))).toBe('none');
  });

  it('leaves a field with no default to the backend', () => {
    expect(describeDefault(field({ type: BackendFieldType.INTEGER }))).toBe('the backend decides');
  });

  it('says an environment adds no variables by default', () => {
    expect(describeDefault(field({ type: BackendFieldType.ENVIRONMENT }))).toBe('none');
  });
});

describe('describeImageDefault', () => {
  it('describes nothing where every variant names one image, which the field declares as its default', () => {
    expect(describeImageDefault({ cuda: 'llama:server', cpu: 'llama:server' })).toBeUndefined();
  });

  it('names each variant where they differ, since the one shown must be the one that runs', () => {
    expect(describeImageDefault({ cpu: 'vllm:cpu', cuda: 'vllm:cuda' })).toBe(
      'vllm:cuda on NVIDIA GPUs, vllm:cpu on CPU only'
    );
  });
});

describe('describeConfigurationValue', () => {
  it('reads a boolean as the control does', () => {
    expect(describeConfigurationValue(true)).toBe('On');
    expect(describeConfigurationValue(false)).toBe('Off');
  });

  it('joins a list', () => {
    expect(describeConfigurationValue([1, 2])).toBe('1, 2');
  });

  it('names a null value rather than reading it as unset', () => {
    expect(describeConfigurationValue(null)).toBe('null');
  });
});
