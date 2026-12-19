import { describe, expect, it, vi } from 'vitest';

import * as configuration from '../../configuration';
import { BackendFieldType, backendField } from '../../configuration';
import { llamaCppDefinition } from './definition';
import { LlamaCppSettings } from './settings';

vi.mock(import('../../configuration'), async importOriginal => {
  const actual = await importOriginal();

  return {
    ...actual,
    configuredNumber: vi.fn(actual.configuredNumber),
    configuredBoolean: vi.fn(actual.configuredBoolean),
    configuredText: vi.fn(actual.configuredText),
    configuredNumberList: vi.fn(actual.configuredNumberList),
    configuredTextList: vi.fn(actual.configuredTextList),
    configuredDevice: vi.fn(actual.configuredDevice),
  };
});

const READERS = [
  { reader: configuration.configuredNumber, types: [BackendFieldType.INTEGER, BackendFieldType.NUMBER] },
  { reader: configuration.configuredBoolean, types: [BackendFieldType.BOOLEAN] },
  { reader: configuration.configuredText, types: [BackendFieldType.TEXT, BackendFieldType.CHOICE] },
  { reader: configuration.configuredNumberList, types: [BackendFieldType.NUMBER_LIST] },
  { reader: configuration.configuredTextList, types: [BackendFieldType.TEXT_LIST] },
  { reader: configuration.configuredDevice, types: [BackendFieldType.DEVICE] },
];

describe('LlamaCppSettings', () => {
  it("reads only fields llama.cpp's complete declaration holds, each through the reader for its type", () => {
    const { declaration } = llamaCppDefinition;
    const settings = new LlamaCppSettings(declaration, {});

    for (const property of Object.values(Object.getOwnPropertyDescriptors(LlamaCppSettings.prototype))) {
      property.get?.call(settings);
    }

    settings.promptCacheBytes(false);
    settings.projectorCard(2);
    settings.draftCard(2);

    const reads = READERS.flatMap(({ reader, types }) =>
      vi.mocked(reader).mock.calls.map(([, , name]) => ({ name, type: backendField(declaration, name)?.type, types }))
    );

    expect(reads.length).toBeGreaterThan(0);

    for (const { name, type, types } of reads) {
      expect(type, name).toBeDefined();
      expect(types, name).toContain(type);
    }
  });

  it("reads a slot count a document unsets as llama-server's own four slots, which unify the cache", () => {
    const { declaration } = llamaCppDefinition;
    const unset = new LlamaCppSettings(declaration, { parallel: null });
    const declared = new LlamaCppSettings(declaration, {});

    expect([unset.slots, unset.kvUnified]).toEqual([4, true]);
    expect([declared.slots, declared.kvUnified]).toEqual([1, false]);
  });
});
