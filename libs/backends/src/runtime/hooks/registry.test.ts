import { describe, expect, it } from 'vitest';

import { BackendId } from '../../backend-id';
import { llamaCppDefinition } from '../../backends/llama-cpp/definition';
import {
  llamaCppChatCompletions,
  llamaCppEmbeddings,
  llamaCppResponses,
  llamaCppTranscription,
} from '../../backends/llama-cpp/mapping';
import {
  BackendField,
  BackendFieldType,
  CONFIGURATION_SCHEMA_VERSION,
  EXTRA_FLAGS_FIELD,
  IMAGE_FIELD,
  backendField,
  validateConfiguration,
} from '../../configuration';
import {
  BackendOperation,
  GIB,
  BackendDefinition,
  StreamDialect,
  VramSource,
  imageVariantOf,
  sharedImage,
  validateDefinition,
} from '../../definition';
import { backendDefinitions, declarationFor, definitionFor } from '../../definitions';
import { buildBackendInput } from '../../test/backend-input.factory';
import { buildContainerInput, buildEstimatedModel, buildModelMetadata } from '../../test/container.factory';
import { EstimateBasis, EstimateInputSource } from '../memory/estimate';
import { VramSizingHook } from '../memory/sizing';
import { renderContainer } from '../render/render';
import { BackendHook, HookKind, HookRegistry } from './hooks';
import { backendErrorFrom } from './mapping';
import { backendFor, backendHooks, hookIssues, mergeHooks, resolveBackend } from './registry';

const size: VramSizingHook = (input, declaration) => ({
  estimate: {
    computed: false,
    missing: [{ source: EstimateInputSource.CONFIGURATION, field: declaration.fields.at(-1)?.name ?? '' }],
    hostCacheBytes: 0,
  },
  cardShares: input.devices.map(() => GIB),
});

const sizer: BackendHook = { kind: HookKind.SIZING, size };

const chatMapping: BackendHook = {
  kind: HookKind.MAPPING,
  operation: BackendOperation.CHAT_COMPLETIONS,
  mapping: { request: request => request, response: () => ({}) as never, chunk: () => ({}) as never },
};

const chat = { path: '/v1/chat/completions', responseFormats: null, streaming: StreamDialect.NONE };

const passthrough = (overrides: Partial<BackendDefinition> = {}): BackendDefinition => ({
  ...llamaCppDefinition,
  operations: { [BackendOperation.CHAT_COMPLETIONS]: chat },
  vram: { estimate: { source: VramSource.NONE } },
  ...overrides,
});

const estimateInput = {
  model: buildEstimatedModel({ sizeBytes: 2 * GIB }),
  companions: [{ field: 'mmproj', sizeBytes: GIB, metadata: null }],
  configuration: { fraction: 0.5 },
  deviceCount: 1,
  devices: [{ deviceKey: 'GPU-0', totalBytes: 24 * GIB }],
};

describe('backendFor', () => {
  it('resolves the registered definition with its hooks', () => {
    const backend = backendFor(BackendId.LLAMA_CPP);

    expect(backend.definition).toBe(llamaCppDefinition);
    expect(backend.mapping.chatCompletions).toBe(llamaCppChatCompletions);
    expect(backend.mapping.responses).toBe(llamaCppResponses);
    expect(backend.mapping.embeddings).toBe(llamaCppEmbeddings);
    expect(backend.mapping.transcription).toBe(llamaCppTranscription);
    expect(backend.mapping.speech).toBeUndefined();
  });

  it('reaches the declaration through the definition', () => {
    expect(declarationFor(BackendId.LLAMA_CPP)).toBe(definitionFor(BackendId.LLAMA_CPP).declaration);
  });
});

describe('hookIssues', () => {
  it('names an unregistered sizing hook by its path', () => {
    const definition = passthrough({ vram: { estimate: { source: VramSource.HOOK, hook: 'nowhere/size' } } });

    expect(hookIssues(definition, new Map())).toEqual([
      { path: 'vram.estimate.hook', message: 'nowhere/size is not a registered hook' },
    ]);
  });

  it('names a mapping hook given as the sizing hook', () => {
    const hooks: HookRegistry = new Map<string, BackendHook>([['x/chat', chatMapping]]);
    const definition = passthrough({ vram: { estimate: { source: VramSource.HOOK, hook: 'x/chat' } } });

    expect(hookIssues(definition, hooks)).toEqual([
      { path: 'vram.estimate.hook', message: 'x/chat is not a sizing hook' },
    ]);
  });

  it('names an unregistered mapping under its operation', () => {
    const operations = { [BackendOperation.EMBEDDINGS]: { ...chat, path: '/v1/embeddings', mapping: 'x/embed' } };

    expect(hookIssues(passthrough({ operations }), new Map())).toEqual([
      { path: 'operations.embeddings.mapping', message: 'x/embed is not a registered hook' },
    ]);
  });

  it('names a mapping registered for another operation, and a sizing hook named as a mapping', () => {
    const hooks: HookRegistry = new Map<string, BackendHook>([
      ['x/chat', chatMapping],
      ['x/size', sizer],
    ]);
    const operations = {
      [BackendOperation.CHAT_COMPLETIONS]: { ...chat, mapping: 'x/size' },
      [BackendOperation.EMBEDDINGS]: { ...chat, path: '/v1/embeddings', mapping: 'x/chat' },
    };

    expect(hookIssues(passthrough({ operations }), hooks)).toEqual([
      { path: 'operations.chatCompletions.mapping', message: 'x/size is not a mapping hook' },
      { path: 'operations.embeddings.mapping', message: 'x/chat maps chatCompletions, not embeddings' },
    ]);
  });
});

describe('mergeHooks', () => {
  it('refuses a name two modules register', () => {
    const one: HookRegistry = new Map<string, BackendHook>([['x/size', sizer]]);

    expect(() => mergeHooks([one, one])).toThrow('The hook x/size is registered twice');
  });
});

describe('resolveBackend', () => {
  it('refuses a definition whose hook does not resolve, naming it', () => {
    const definition = passthrough({ vram: { estimate: { source: VramSource.HOOK, hook: 'nowhere/size' } } });

    expect(() => resolveBackend(definition, new Map())).toThrow(
      'vram.estimate.hook nowhere/size is not a registered hook'
    );
  });

  it('refuses a definition the schema refuses, naming the path', () => {
    const definition = passthrough({ environment: { CUDA_VISIBLE_DEVICES: '0' } });

    expect(() => resolveBackend(definition, new Map())).toThrow('environment.CUDA_VISIBLE_DEVICES is reserved');
  });

  it('relays an operation with no mapping hook as bytes, and maps its failures all the same', () => {
    const backend = resolveBackend(passthrough(), new Map());

    expect(backend.mapping.chatCompletions).toBeUndefined();
    expect(backend.mapping.error(502, 'Bad gateway')).toEqual(backendErrorFrom(502, 'Bad gateway'));
  });

  it('sizes nothing where the definition declares no estimate', () => {
    expect(resolveBackend(passthrough(), new Map()).sizeVram(estimateInput)).toEqual({
      estimate: { computed: false, missing: [], hostCacheBytes: 0 },
      cardShares: null,
    });
  });

  it('sizes by the configured share where the definition declares one', () => {
    const fraction: BackendField = {
      name: 'fraction',
      label: 'Fraction',
      description: '',
      group: 'advanced',
      type: BackendFieldType.NUMBER,
      min: 0.05,
      max: 1,
    };
    const declaration = {
      ...llamaCppDefinition.declaration,
      fields: [...llamaCppDefinition.declaration.fields, fraction],
    };
    const backend = resolveBackend(
      passthrough({ declaration, vram: { estimate: { source: VramSource.CONFIGURATION, fractionField: 'fraction' } } }),
      new Map()
    );
    const sizing = backend.sizeVram(estimateInput);

    expect(sizing.estimate).toMatchObject({ basis: EstimateBasis.CONFIGURATION });
    expect(sizing.cardShares).toEqual([24 * GIB]);
  });

  it('sizes a configured size by its field and places it evenly across the cards', () => {
    const sizing = backendFor(BackendId.VLLM_OMNI).sizeVram(estimateInput);

    expect(sizing.estimate).toMatchObject({ basis: EstimateBasis.CONFIGURATION });
    expect(sizing.cardShares).toEqual([1]);
  });

  it("sizes by the hook the definition names, handing it the definition's declaration", () => {
    const hooks: HookRegistry = new Map<string, BackendHook>([['x/size', sizer]]);
    const declaration = {
      ...llamaCppDefinition.declaration,
      fields: [...llamaCppDefinition.declaration.fields, { ...llamaCppDefinition.declaration.fields[0], name: 'own' }],
    };
    const definition = passthrough({ declaration, vram: { estimate: { source: VramSource.HOOK, hook: 'x/size' } } });

    expect(resolveBackend(definition, hooks).sizeVram(estimateInput)).toEqual({
      estimate: {
        computed: false,
        missing: [{ source: EstimateInputSource.CONFIGURATION, field: 'own' }],
        hostCacheBytes: 0,
      },
      cardShares: [GIB],
    });
  });

  it('sizes by the weights on disk where the definition declares a factor', () => {
    const backend = resolveBackend(
      passthrough({ vram: { estimate: { source: VramSource.WEIGHTS, factor: 1.5, overheadBytesPerDevice: GIB } } }),
      new Map()
    );

    const sizing = backend.sizeVram(estimateInput);

    expect(sizing.estimate).toMatchObject({ basis: EstimateBasis.WEIGHTS });
    expect(sizing.cardShares).toBeNull();
  });
});

describe.each(Object.values(backendDefinitions))('the $id definition', definition => {
  const { declaration } = definition;
  const namesNoHook =
    definition.vram.estimate.source !== VramSource.HOOK &&
    Object.values(definition.operations).every(entry => entry.mapping === undefined);

  it('parses against the definition schema', () => {
    expect(validateDefinition(definition).issues).toEqual([]);
  });

  it('survives a JSON round trip unchanged', () => {
    const roundTripped: unknown = JSON.parse(JSON.stringify(definition));

    expect(roundTripped).toStrictEqual(definition);
    expect(validateDefinition(roundTripped).definition).toEqual(definition);
  });

  it('names only hooks that resolve to the right kind', () => {
    expect(hookIssues(definition, backendHooks)).toEqual([]);
  });

  it.runIf(namesNoHook)('resolves against an empty hook registry, since it names no hook', () => {
    expect(() => resolveBackend(definition, new Map())).not.toThrow();
  });

  it('registers under the backend it names', () => {
    expect(backendDefinitions[definition.id]).toBe(definition);
  });

  it('serves at least one operation', () => {
    expect(Object.keys(definition.operations).length).toBeGreaterThan(0);
  });

  it('gives a stop grace period before a kill escalates', () => {
    expect(definition.container.stopGraceSeconds).toBeGreaterThan(0);
  });

  it('renders its container settings into the specification', () => {
    const architecture = definition.vram.launch?.architectures.at(0)?.architecture;
    const model = buildModelMetadata(architecture === undefined ? {} : { architecture });
    const specification = renderContainer(definition, buildContainerInput({ model }));

    expect(specification.sharedMemoryBytes).toBe(definition.container.sharedMemoryBytes);
    expect(specification.stopGraceSeconds).toBe(definition.container.stopGraceSeconds);
    expect(specification.readiness.probe).toEqual(definition.readiness.probe);
    expect(specification.mounts.every(mount => mount.containerPath.startsWith(definition.modelMount))).toBe(true);
  });

  it('renders the same container from a fixed input', () => {
    expect(renderContainer(definition, buildBackendInput(definition.id))).toMatchSnapshot();
  });

  it('names the image a CPU-only placement runs and the one a pinned card runs', () => {
    const images = definition.images;

    expect({
      cpu: images[imageVariantOf({ cpu: true, gpus: [] })],
      cuda: images[imageVariantOf({ cpu: false, gpus: ['GPU-0'] })],
    }).toMatchSnapshot();
  });

  it('states the schema version the code understands', () => {
    expect(declaration.schemaVersion).toBe(CONFIGURATION_SCHEMA_VERSION);
  });

  it('names each flag once', () => {
    const flags = declaration.fields.map(field => field.flag).filter(flag => flag !== undefined);

    expect(new Set(flags).size).toBe(flags.length);
  });

  it('carries the extra flags escape hatch wherever it declares a flag', () => {
    const takesFlags = declaration.fields.some(field => field.flag !== undefined);

    expect(backendField(declaration, EXTRA_FLAGS_FIELD)?.type).toBe(takesFlags ? BackendFieldType.FLAGS : undefined);
  });

  it('refuses as an extra flag every flag its own argv passes', () => {
    const field = backendField(declaration, EXTRA_FLAGS_FIELD);
    const reserved = field?.type === BackendFieldType.FLAGS ? (field.reserved ?? []) : [];

    for (const flag of reserved) {
      expect(validateConfiguration(declaration, { [EXTRA_FLAGS_FIELD]: [`${flag} x`] }).valid).toBe(false);
    }

    expect(reserved.includes('--port')).toBe(field !== undefined);
  });

  it('declares the image as a field passed as no flag, defaulting to the one image every variant names', () => {
    const image = backendField(declaration, IMAGE_FIELD);

    expect(image?.type).toBe(BackendFieldType.TEXT);
    expect(image?.flag).toBeUndefined();
    expect(image?.default).toBe(sharedImage(definition.images));
  });

  it('reads more than an open port before it says the model is served', () => {
    expect(definition.readiness.probe.passStatuses).not.toContain(503);
  });

  it('declares defaults that validate against itself', () => {
    const defaults = Object.fromEntries(
      declaration.fields.filter(field => field.default !== undefined).map(field => [field.name, field.default])
    );

    expect(validateConfiguration(declaration, defaults).issues).toEqual([]);
  });
});
