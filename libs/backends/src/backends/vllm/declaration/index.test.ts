import { describe, expect, it } from 'vitest';

import { declarationIssues, modelReferenceFields, validateConfiguration } from '../../../configuration';
import { ModelType } from '../../../model';
import { LaunchBinding, declaredArguments, renderContainer } from '../../../runtime';
import { buildContainerInput } from '../../../test/container.factory';
import { vllmDefinition } from '../definition';

const FINGERPRINT = 'a'.repeat(64);

const input = buildContainerInput({
  servedModel: 'qwen',
  weights: { hostPath: '/srv/models/qwen' },
  configuration: {},
  image: 'vllm/vllm-openai:v0.35.0',
});

describe('vllmDeclaration', () => {
  it('lays its fields out in the order the form shows them and the command line passes them', () => {
    expect(vllmDefinition.declaration.fields.map(field => field.name)).toEqual([
      'image',
      'environment',
      'startTimeoutSeconds',
      'gpuMemoryUtilization',
      'maxModelLen',
      'allowLongMaxModelLen',
      'kvCacheDtype',
      'enablePrefixCaching',
      'maxNumSeqs',
      'maxNumBatchedTokens',
      'streamInterval',
      'performanceMode',
      'enforceEager',
      'optimizationLevel',
      'maxCudagraphCaptureSize',
      'pipelineParallelSize',
      'speculativeModel',
      'speculativeMethod',
      'speculativeTokens',
      'dtype',
      'quantization',
      'trustRemoteCode',
      'tokenizerMode',
      'configFormat',
      'safetensorsLoadStrategy',
      'languageModelOnly',
      'mmEncoderTpMode',
      'mmProcessorCacheGb',
      'mmProcessorKwargs',
      'limitMmPerPrompt',
      'mediaIoKwargs',
      'chatTemplate',
      'defaultChatTemplateKwargs',
      'chatTemplateContentFormat',
      'toolCallParser',
      'excludeToolsWhenToolChoiceNone',
      'reasoningParser',
      'generationConfig',
      'overrideGenerationConfig',
      'seed',
      'maxLogprobs',
      'convert',
      'poolerConfig',
      'extraFlags',
    ]);
  });

  it('gives each tab its own group, and heads the two that hold the most', () => {
    expect(
      vllmDefinition.declaration.groups.map(group => [group.group, (group.headings ?? []).map(entry => entry.heading)])
    ).toEqual([
      ['container', []],
      ['memory', ['share', 'batching', 'graphs']],
      ['parallel', []],
      ['speculative', []],
      ['loading', []],
      ['multimodal', ['processing', 'requests']],
      ['chat', []],
      ['sampling', []],
      ['pooling', []],
      ['advanced', []],
    ]);
    expect(declarationIssues(vllmDefinition.declaration)).toEqual([]);
  });

  it('passes each setting the document gives under its own flag', () => {
    const args = declaredArguments(vllmDefinition.declaration, {
      streamInterval: 4,
      performanceMode: 'throughput',
      optimizationLevel: 0,
      maxCudagraphCaptureSize: 16,
      tokenizerMode: 'mistral',
      configFormat: 'mistral',
      safetensorsLoadStrategy: 'prefetch',
      mmEncoderTpMode: 'data',
      mmProcessorCacheGb: 0,
      mmProcessorKwargs: '{"num_crops": 4}',
      limitMmPerPrompt: '{"image": 2, "video": 0}',
      mediaIoKwargs: '{"video": {"num_frames": 40}}',
      chatTemplateContentFormat: 'openai',
      excludeToolsWhenToolChoiceNone: true,
      generationConfig: 'vllm',
      overrideGenerationConfig: '{"temperature": 0.6}',
      seed: 7,
      maxLogprobs: -1,
      convert: 'embed',
      poolerConfig: '{"pooling_type": "MEAN"}',
    });

    expect(args).toEqual([
      '--gpu-memory-utilization',
      '0.92',
      '--stream-interval',
      '4',
      '--performance-mode',
      'throughput',
      '--optimization-level',
      '0',
      '--max-cudagraph-capture-size',
      '16',
      '--tokenizer-mode',
      'mistral',
      '--config-format',
      'mistral',
      '--safetensors-load-strategy',
      'prefetch',
      '--mm-encoder-tp-mode',
      'data',
      '--mm-processor-cache-gb',
      '0',
      '--mm-processor-kwargs',
      '{"num_crops": 4}',
      '--limit-mm-per-prompt',
      '{"image": 2, "video": 0}',
      '--media-io-kwargs',
      '{"video": {"num_frames": 40}}',
      '--chat-template-content-format',
      'openai',
      '--exclude-tools-when-tool-choice-none',
      '--generation-config',
      'vllm',
      '--override-generation-config',
      '{"temperature": 0.6}',
      '--seed',
      '7',
      '--max-logprobs',
      '-1',
      '--convert',
      'embed',
      '--pooler-config',
      '{"pooling_type": "MEAN"}',
    ]);
  });

  it('allows a longer context through its variable, and passes no flag for it', () => {
    const allowed = renderContainer(vllmDefinition, { ...input, configuration: { allowLongMaxModelLen: true } });

    expect(allowed.environment).toMatchObject({ VLLM_ALLOW_LONG_MAX_MODEL_LEN: 'true' });
    expect(allowed.command.join(' ')).not.toContain('ALLOW_LONG');
    expect(renderContainer(vllmDefinition, input).environment).not.toHaveProperty('VLLM_ALLOW_LONG_MAX_MODEL_LEN');
  });

  it('takes any catalogued model as the draft, and passes the path it is mounted at', () => {
    expect(modelReferenceFields(vllmDefinition.declaration).map(field => [field.name, field.modelType])).toEqual([
      ['speculativeModel', ModelType.MODEL],
    ]);

    const args = declaredArguments(
      vllmDefinition.declaration,
      { speculativeModel: FINGERPRINT, speculativeTokens: 3 },
      new LaunchBinding(new Map([['speculativeModel', '/models/speculativeModel/eagle3-head']]))
    );

    expect(args).toEqual([
      '--gpu-memory-utilization',
      '0.92',
      '--spec-model',
      '/models/speculativeModel/eagle3-head',
      '--spec-tokens',
      '3',
    ]);
  });

  it('refuses a seed past 32 bits and an optimisation level past 3, which vLLM refuses at start', () => {
    const result = validateConfiguration(vllmDefinition.declaration, { seed: 2 ** 32, optimizationLevel: 4 });

    expect(result.issues.map(issue => issue.field)).toEqual(['optimizationLevel', 'seed']);
  });
});
