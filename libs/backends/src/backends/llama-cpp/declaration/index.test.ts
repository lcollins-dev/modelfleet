import { describe, expect, it } from 'vitest';

import {
  BackendFieldType,
  ENVIRONMENT_FIELD,
  EXTRA_FLAGS_FIELD,
  IMAGE_FIELD,
  START_TIMEOUT_FIELD,
  backendField,
  declarationIssues,
  modelReferenceFields,
  validateConfiguration,
} from '../../../configuration';
import { ModelType } from '../../../model';
import { LaunchBinding, declaredArguments } from '../../../runtime';
import { llamaCppDefinition } from '../definition';

const FINGERPRINT = 'a'.repeat(64);

describe('llamaCppDeclaration', () => {
  it('covers the flags the configuration form offers', () => {
    const names = llamaCppDefinition.declaration.fields.map(field => field.name);

    expect(names).toEqual([
      'image',
      'environment',
      'startTimeoutSeconds',
      'contextSize',
      'parallel',
      'kvUnified',
      'batchSize',
      'ubatchSize',
      'contBatching',
      'ropeScaling',
      'ropeScale',
      'ropeFreqBase',
      'ropeFreqScale',
      'fitTarget',
      'cpuMoeLayers',
      'cpuMoe',
      'cpuFfnLayers',
      'moeCacheMib',
      'moeCacheCpuShare',
      'splitMode',
      'tensorSplit',
      'tensorOverrides',
      'cacheTypeK',
      'cacheTypeV',
      'flashAttn',
      'noKvOffload',
      'swaFull',
      'promptCache',
      'cacheReuse',
      'ctxCheckpoints',
      'loadMode',
      'lazyMode',
      'threads',
      'threadsBatch',
      'numa',
      'mmproj',
      'mmprojDevice',
      'noMmprojOffload',
      'mediaAllowPrivateUrls',
      'imageMinTokens',
      'imageMaxTokens',
      'ttsVoice',
      'ttsLang',
      'draftModel',
      'speculativeType',
      'draftDevice',
      'draftTokens',
      'draftTokensMin',
      'draftProbabilityMin',
      'temperature',
      'topK',
      'topP',
      'minP',
      'repeatPenalty',
      'jinja',
      'chatTemplate',
      'chatTemplateKwargs',
      'reasoning',
      'reasoningFormat',
      'reasoningBudget',
      'reasoningEffort',
      'embeddings',
      'reranking',
      'pooling',
      'extraFlags',
    ]);
  });

  it("names the backend's own flag for every field passed as one argument", () => {
    const withoutFlag = llamaCppDefinition.declaration.fields.filter(field => field.flag === undefined);

    expect(withoutFlag.map(field => field.name)).toEqual([
      IMAGE_FIELD,
      ENVIRONMENT_FIELD,
      START_TIMEOUT_FIELD,
      EXTRA_FLAGS_FIELD,
    ]);
  });

  it('carries an off flag for every setting the backend defaults to on', () => {
    expect(backendField(llamaCppDefinition.declaration, 'contBatching')).toMatchObject({
      flag: '--cont-batching',
      offFlag: '--no-cont-batching',
    });
    expect(backendField(llamaCppDefinition.declaration, 'jinja')).toMatchObject({
      flag: '--jinja',
      offFlag: '--no-jinja',
      default: true,
    });
  });

  it('declares a default only where Modelfleet depends on the value, leaving the rest to the image', () => {
    const declared = llamaCppDefinition.declaration.fields.filter(field => field.default !== undefined);

    expect(declared.map(field => field.name)).toEqual([
      'startTimeoutSeconds',
      'contextSize',
      'parallel',
      'ubatchSize',
      'cacheTypeK',
      'cacheTypeV',
      'jinja',
    ]);
  });

  it('launches an untouched document with the declared defaults alone', () => {
    expect(declaredArguments(llamaCppDefinition.declaration, {})).toEqual([
      '--ctx-size',
      '4096',
      '--parallel',
      '1',
      '--ubatch-size',
      '512',
      '--cache-type-k',
      'f16',
      '--cache-type-v',
      'f16',
      '--jinja',
    ]);
  });

  it('declares no boolean default that would reach the backend as nothing', () => {
    const silent = llamaCppDefinition.declaration.fields.filter(
      field => field.type === BackendFieldType.BOOLEAN && field.offFlag === undefined && field.default === false
    );

    expect(silent).toEqual([]);
  });

  it('passes the flags llama.cpp reads in order where a later one changes an earlier one', () => {
    const args = declaredArguments(
      llamaCppDefinition.declaration,
      {
        mmproj: FINGERPRINT,
        mmprojDevice: 1,
        noMmprojOffload: true,
        cpuMoe: true,
        cpuMoeLayers: 4,
        cpuFfnLayers: 2,
        tensorOverrides: ['token_embd.weight=CPU'],
      },
      new LaunchBinding(new Map([['mmproj', '/models/mmproj/mmproj.gguf']]))
    );
    const at = (flag: string): number => args.indexOf(flag);

    // `--mmproj-device` turns projector offload back on, so the RAM switch must follow it.
    expect(at('--mmproj-device')).toBeLessThan(at('--no-mmproj-offload'));

    // llama.cpp places a tensor by the first pattern matching it, so the layer fields' patterns win over an override.
    for (const layerFlag of ['--cpu-moe', '--n-cpu-moe', '--n-cpu-ffn']) {
      expect(at(layerFlag)).toBeGreaterThan(-1);
      expect(at(layerFlag)).toBeLessThan(at('--override-tensor'));
    }
  });

  it('takes the tensor split as a list, so it is overridden whole', () => {
    expect(backendField(llamaCppDefinition.declaration, 'tensorSplit')?.type).toBe(BackendFieldType.NUMBER_LIST);
  });

  it('writes the tensor overrides as the one comma-separated list llama.cpp takes', () => {
    const tensorOverrides = ['per_layer_token_embd.weight=CPU', 'blk\\.0\\.=CUDA1'];
    const args = declaredArguments(llamaCppDefinition.declaration, { tensorOverrides });
    const at = args.indexOf('--override-tensor');

    expect(args.slice(at, at + 2)).toEqual(['--override-tensor', 'per_layer_token_embd.weight=CPU,blk\\.0\\.=CUDA1']);
  });

  it('takes the projector as a reference to a catalogued projector, not a path', () => {
    expect(backendField(llamaCppDefinition.declaration, 'mmproj')).toMatchObject({
      flag: '--mmproj',
      type: BackendFieldType.MODEL_REFERENCE,
      modelType: ModelType.PROJECTOR,
    });
  });

  it('names every model reference field so the agent protocol can carry it', () => {
    const names = modelReferenceFields(llamaCppDefinition.declaration).map(field => field.name);

    expect(names).not.toEqual([]);

    for (const name of names) {
      expect(name).toMatch(/^[A-Za-z0-9_]+$/);
    }
  });

  it('accepts a fingerprint for the projector and refuses anything else', () => {
    expect(validateConfiguration(llamaCppDefinition.declaration, { mmproj: FINGERPRINT }).valid).toBe(true);
    expect(validateConfiguration(llamaCppDefinition.declaration, { mmproj: null }).valid).toBe(true);

    expect(
      validateConfiguration(llamaCppDefinition.declaration, { mmproj: '/models/mmproj-F16.gguf' }).issues.map(
        issue => issue.field
      )
    ).toEqual(['mmproj']);
  });

  it('validates a document a user would write', () => {
    const result = validateConfiguration(llamaCppDefinition.declaration, {
      contextSize: 32768,
      splitMode: 'tensor',
      tensorSplit: [0.5, 0.5],
      cacheTypeK: 'iq4_nl',
      cacheTypeV: 'q8_0',
      flashAttn: 'on',
      loadMode: 'mmap+mlock',
      jinja: true,
      extraFlags: ['--no-warmup'],
    });

    expect(result.valid).toBe(true);
    expect(result.unmodelledFields).toEqual([]);
  });

  it('reports the field and the reason where a document is wrong', () => {
    const result = validateConfiguration(llamaCppDefinition.declaration, { contextSize: -1, cacheTypeK: 'q3_0' });

    expect(result.issues.map(issue => `${issue.field}: ${issue.reason}`)).toEqual([
      'contextSize: belowMinimum',
      'cacheTypeK: notAChoice',
    ]);
  });

  it('refuses an empty voice, speech language, chat template, template arguments or reasoning effort', () => {
    const result = validateConfiguration(llamaCppDefinition.declaration, {
      ttsVoice: '',
      ttsLang: '',
      chatTemplate: '',
      chatTemplateKwargs: '',
      reasoningEffort: '',
    });

    expect(result.issues.map(issue => issue.field)).toEqual([
      'ttsVoice',
      'ttsLang',
      'chatTemplate',
      'chatTemplateKwargs',
      'reasoningEffort',
    ]);
  });

  it('offers the three lazy modes and declares no default, so an unset field reaches the backend as its own', () => {
    expect(backendField(llamaCppDefinition.declaration, 'lazyMode')).toMatchObject({
      flag: '--lazy-mode',
      group: 'memory',
      type: BackendFieldType.CHOICE,
      choices: ['auto', 'on', 'off'],
    });
    expect(backendField(llamaCppDefinition.declaration, 'lazyMode')?.default).toBeUndefined();
  });

  it('passes the lazy mode the estimate reads', () => {
    expect(declaredArguments(llamaCppDefinition.declaration, { lazyMode: 'off' })).toEqual(
      expect.arrayContaining(['--lazy-mode', 'off'])
    );
  });

  it('explains tensor-mode memory requirements and default GPU shares', () => {
    const description = backendField(llamaCppDefinition.declaration, 'splitMode')?.description ?? '';

    expect(description).toContain('disables fitting');
    expect(description).toContain('whole model in VRAM');
    expect(description).toContain('splits equally unless Tensor split is set');
  });

  it('declares the prompt cache in MiB with no default, so an unset field passes no flag', () => {
    expect(backendField(llamaCppDefinition.declaration, 'promptCache')).toMatchObject({
      flag: '--cache-ram',
      group: 'memory',
      type: BackendFieldType.INTEGER,
      min: 0,
    });
    expect(backendField(llamaCppDefinition.declaration, 'promptCache')?.default).toBeUndefined();
    expect(declaredArguments(llamaCppDefinition.declaration, {})).not.toContain('--cache-ram');
  });

  it.each([
    [2048, '2048'],
    [0, '0'],
  ])('passes a prompt cache of %d MiB', (promptCache, argument) => {
    expect(declaredArguments(llamaCppDefinition.declaration, { promptCache })).toEqual(
      expect.arrayContaining(['--cache-ram', argument])
    );
  });

  it('refuses a negative prompt cache, which llama.cpp reads as no byte limit', () => {
    const result = validateConfiguration(llamaCppDefinition.declaration, { promptCache: -1 });

    expect(result.issues.map(issue => issue.field)).toEqual(['promptCache']);
  });

  it('declares the fit target in MiB under GPU offload with no default, so an unset field passes no flag', () => {
    expect(backendField(llamaCppDefinition.declaration, 'fitTarget')).toMatchObject({
      flag: '--fit-target',
      group: 'gpu',
      type: BackendFieldType.INTEGER,
      min: 0,
    });
    expect(backendField(llamaCppDefinition.declaration, 'fitTarget')?.default).toBeUndefined();
    expect(declaredArguments(llamaCppDefinition.declaration, {})).not.toContain('--fit-target');
  });

  it.each([
    [512, '512'],
    [0, '0'],
  ])('passes a fit target of %d MiB', (fitTarget, argument) => {
    expect(declaredArguments(llamaCppDefinition.declaration, { fitTarget })).toEqual(
      expect.arrayContaining(['--fit-target', argument])
    );
  });

  it('refuses a negative fit target, which llama.cpp cannot read as a size', () => {
    const result = validateConfiguration(llamaCppDefinition.declaration, { fitTarget: -1 });

    expect(result.issues.map(issue => issue.field)).toEqual(['fitTarget']);
  });

  it('says where the fit target has no effect', () => {
    const description = backendField(llamaCppDefinition.declaration, 'fitTarget')?.description;

    expect(description).toContain(
      'Takes effect only with automatic fitting. Tensor mode, multi-GPU tensor splits, tensor overrides, or expert or FFN layers on the CPU disable fitting.'
    );
  });

  it('offers keeping the projector off the GPU beside the projector', () => {
    expect(backendField(llamaCppDefinition.declaration, 'noMmprojOffload')).toMatchObject({
      flag: '--no-mmproj-offload',
      group: 'multimodal',
      heading: 'projector',
      type: BackendFieldType.BOOLEAN,
    });
  });

  it.each([
    [true, true],
    [false, false],
    [undefined, false],
  ])('with the projector option at %s, passing the flag is %s', (noMmprojOffload, passed) => {
    expect(declaredArguments(llamaCppDefinition.declaration, { noMmprojOffload }).includes('--no-mmproj-offload')).toBe(
      passed
    );
  });

  it('refuses a lazy mode the backend does not take', () => {
    const result = validateConfiguration(llamaCppDefinition.declaration, { lazyMode: 'sometimes' });

    expect(result.issues.map(issue => `${issue.field}: ${issue.reason}`)).toEqual(['lazyMode: notAChoice']);
  });

  it('takes the draft model as a reference to a catalogued draft', () => {
    expect(backendField(llamaCppDefinition.declaration, 'draftModel')).toMatchObject({
      flag: '--spec-draft-model',
      type: BackendFieldType.MODEL_REFERENCE,
      modelType: ModelType.DRAFT,
    });
  });

  it('offers the purpose-built draft types and the n-gram types, and no draft-simple, which takes a plain model', () => {
    expect(backendField(llamaCppDefinition.declaration, 'speculativeType')).toMatchObject({
      flag: '--spec-type',
      type: BackendFieldType.CHOICE,
      choices: [
        'draft-mtp',
        'draft-dflash',
        'draft-dflash2',
        'draft-lilicorr',
        'draft-dspark',
        'draft-eagle3',
        'ngram-mod',
        'ngram-simple',
        'ngram-map-k',
        'ngram-map-k4v',
        'ngram-cache',
      ],
    });
  });

  it('passes an n-gram type with no draft named, since it drafts from the tokens already seen', () => {
    expect(declaredArguments(llamaCppDefinition.declaration, { speculativeType: 'ngram-mod' })).toEqual(
      expect.arrayContaining(['--spec-type', 'ngram-mod'])
    );
  });

  it('passes the sampling defaults as written, and none when unset', () => {
    const args = declaredArguments(llamaCppDefinition.declaration, {
      temperature: 0.6,
      topK: 20,
      topP: 0.95,
      minP: 0,
      repeatPenalty: 1.05,
    });

    expect(args).toEqual(
      expect.arrayContaining([
        '--temp',
        '0.6',
        '--top-k',
        '20',
        '--top-p',
        '0.95',
        '--min-p',
        '0',
        '--repeat-penalty',
        '1.05',
      ])
    );
    expect(declaredArguments(llamaCppDefinition.declaration, {}).join(' ')).not.toMatch(
      /--temp|--top-k|--top-p|--min-p|--repeat-penalty/
    );
  });

  it('refuses sampling defaults llama.cpp refuses or cannot read as a probability', () => {
    const result = validateConfiguration(llamaCppDefinition.declaration, {
      temperature: -1,
      topK: -1,
      topP: 1.5,
      minP: -0.1,
      repeatPenalty: 0,
    });

    expect(result.issues.map(issue => issue.field)).toEqual(['temperature', 'topK', 'topP', 'minP', 'repeatPenalty']);
  });

  it('fetches media from private addresses only when set', () => {
    expect(declaredArguments(llamaCppDefinition.declaration, {})).not.toContain('--media-allow-private-urls');
    expect(declaredArguments(llamaCppDefinition.declaration, { mediaAllowPrivateUrls: true })).toContain(
      '--media-allow-private-urls'
    );
  });

  it('passes the image, speech, draft tuning and reasoning effort settings as written', () => {
    const args = declaredArguments(llamaCppDefinition.declaration, {
      imageMinTokens: 256,
      imageMaxTokens: 4096,
      ttsVoice: 'alba',
      ttsLang: 'en',
      draftTokensMin: 2,
      draftProbabilityMin: 0.75,
      moeCacheCpuShare: 0.5,
      reasoningEffort: 'low',
    });

    expect(args).toEqual(
      expect.arrayContaining([
        '--image-min-tokens',
        '256',
        '--image-max-tokens',
        '4096',
        '--tts-voice',
        'alba',
        '--tts-lang',
        'en',
        '--spec-draft-n-min',
        '2',
        '--spec-draft-p-min',
        '0.75',
        '--moe-cache-cpu-share',
        '0.5',
        '--reasoning-effort',
        'low',
      ])
    );
  });

  it('refuses a share or probability outside 0 to 1', () => {
    const result = validateConfiguration(llamaCppDefinition.declaration, {
      moeCacheCpuShare: 1.5,
      draftProbabilityMin: -0.5,
    });

    expect(result.issues.map(issue => issue.field)).toEqual(['moeCacheCpuShare', 'draftProbabilityMin']);
  });

  it('launches a draft from its mounted path, with its type and token limit as set', () => {
    const companions = new Map([['draftModel', '/models/draftModel/dspark.gguf']]);
    const args = declaredArguments(
      llamaCppDefinition.declaration,
      { draftModel: FINGERPRINT, speculativeType: 'draft-dspark', draftTokens: 16 },
      new LaunchBinding(companions)
    );

    expect(args).toEqual(
      expect.arrayContaining([
        '--spec-draft-model',
        '/models/draftModel/dspark.gguf',
        '--spec-type',
        'draft-dspark',
        '--spec-draft-n-max',
        '16',
      ])
    );
  });

  it('passes a speculative type with no draft named, since MTP can run from the main model', () => {
    expect(declaredArguments(llamaCppDefinition.declaration, { speculativeType: 'draft-mtp' })).toEqual(
      expect.arrayContaining(['--spec-type', 'draft-mtp'])
    );
  });

  it('requires a dflash file for the DFlash family, which llama.cpp aborts on otherwise', () => {
    expect(llamaCppDefinition.declaration.referenceRequirements).toEqual([
      {
        choiceField: 'speculativeType',
        choices: ['draft-dflash', 'draft-dflash2', 'draft-lilicorr', 'draft-dspark'],
        referenceField: 'draftModel',
        architecture: 'dflash',
      },
    ]);
  });

  it('heads every field of a group that declares headings, so none renders above them by accident', () => {
    const declaration = llamaCppDefinition.declaration;
    const headed = new Set(declaration.groups.filter(group => group.headings !== undefined).map(group => group.group));
    const unheaded = declaration.fields.filter(field => headed.has(field.group) && field.heading === undefined);

    expect(unheaded.map(field => field.name)).toEqual([]);
  });

  it('declares a requirement over fields it holds', () => {
    expect(declarationIssues(llamaCppDefinition.declaration)).toEqual([]);
    expect(
      declarationIssues({
        ...llamaCppDefinition.declaration,
        referenceRequirements: [
          { choiceField: 'nope', choices: ['a'], referenceField: 'draftModel', architecture: 'dflash' },
        ],
      })
    ).toEqual([{ path: ['referenceRequirements', 0, 'choiceField'], message: 'nope is not a field' }]);
  });

  it('offers the FP8 cache type for keys and values', () => {
    expect(
      validateConfiguration(llamaCppDefinition.declaration, { cacheTypeK: 'f8_e4m3', cacheTypeV: 'f8_e4m3' }).issues
    ).toEqual([]);
  });

  it('passes the cache settings the estimate reads, and nothing for them when unset', () => {
    const args = declaredArguments(llamaCppDefinition.declaration, {
      kvUnified: false,
      swaFull: true,
      ctxCheckpoints: 4,
      moeCacheMib: 2048,
    });

    expect(args).toEqual(
      expect.arrayContaining(['--no-kv-unified', '--swa-full', '--ctx-checkpoints', '4', '--moe-cache-mib', '2048'])
    );
    expect(declaredArguments(llamaCppDefinition.declaration, {}).join(' ')).not.toMatch(
      /kv-unified|swa-full|ctx-checkpoints|moe-cache/
    );
  });

  it('passes the reasoning and server settings as written', () => {
    const args = declaredArguments(llamaCppDefinition.declaration, {
      reasoning: 'off',
      reasoningFormat: 'deepseek',
      reasoningBudget: -1,
      chatTemplateKwargs: '{"reasoning_effort":"low"}',
      cacheReuse: 256,
    });

    expect(args).toEqual(
      expect.arrayContaining([
        '--reasoning',
        'off',
        '--reasoning-format',
        'deepseek',
        '--reasoning-budget',
        '-1',
        '--chat-template-kwargs',
        '{"reasoning_effort":"low"}',
        '--cache-reuse',
        '256',
      ])
    );
  });

  it('refuses a reasoning budget below -1 and a negative checkpoint count, MoE cache or reuse chunk', () => {
    const result = validateConfiguration(llamaCppDefinition.declaration, {
      reasoningBudget: -2,
      ctxCheckpoints: -1,
      moeCacheMib: -1,
      cacheReuse: -1,
    });

    expect(result.issues.map(issue => issue.field)).toEqual([
      'moeCacheMib',
      'cacheReuse',
      'ctxCheckpoints',
      'reasoningBudget',
    ]);
  });

  it("refuses an extra flag that sets a declared field through one of llama.cpp's aliases", () => {
    const result = validateConfiguration(llamaCppDefinition.declaration, {
      extraFlags: ['-c 32768', '--temperature 0.2', '-no-kvu', '--kv-offload', '-mmdev CUDA1', '--device_draft none'],
    });

    expect(result.issues.map(issue => issue.message)).toEqual([
      'extraFlags[0] sets -c, which the Context size setting passes',
      'extraFlags[1] sets --temperature, which the Temperature setting passes',
      'extraFlags[2] sets -no-kvu, which the Unified KV cache setting passes',
      'extraFlags[3] sets --kv-offload, which the Keep the KV cache off the GPU setting passes',
      'extraFlags[4] sets -mmdev, which the Projector GPU setting passes',
      'extraFlags[5] sets --device_draft, which the Draft model GPU setting passes',
    ]);
  });

  it('gives every flag spelling to one field alone', () => {
    const fields = llamaCppDefinition.declaration.fields;
    const spellings = fields.flatMap(field => [
      ...(field.flag === undefined ? [] : [field.flag]),
      ...(field.type === BackendFieldType.BOOLEAN && field.offFlag !== undefined ? [field.offFlag] : []),
      ...(field.aliases ?? []),
    ]);

    expect(new Set(spellings).size).toBe(spellings.length);
  });

  it('refuses a row split, which the CUDA build no longer loads', () => {
    const result = validateConfiguration(llamaCppDefinition.declaration, { splitMode: 'row' });

    expect(result.issues.map(issue => `${issue.field}: ${issue.reason}`)).toEqual(['splitMode: notAChoice']);
  });
});
