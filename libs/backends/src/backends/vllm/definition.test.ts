import { describe, expect, it } from 'vitest';

import { BackendId } from '../../backend-id';
import { validateConfiguration } from '../../configuration';
import { BackendOperation, GIB, StreamDialect } from '../../definition';
import { ModelTask } from '../../model';
import { EstimateBasis, backendFor, renderContainer } from '../../runtime';
import { buildBackendInput } from '../../test/backend-input.factory';
import { buildEstimatedModel, buildModelMetadata } from '../../test/container.factory';
import { vllmDefinition } from './definition';

const FIRST_GPU = 'GPU-11111111-2222-3333-4444-555555555555';
const SECOND_GPU = 'GPU-66666666-7777-8888-9999-000000000000';
const FOUR_GPUS = [
  FIRST_GPU,
  SECOND_GPU,
  'GPU-aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
  'GPU-ffffffff-0000-1111-2222-333333333333',
];

const whisperInput = buildBackendInput(BackendId.VLLM);

const servingTasks = (tasks: ModelTask[], configuration = {}): readonly string[] =>
  renderContainer(vllmDefinition, {
    ...whisperInput,
    model: buildModelMetadata({ architecture: null, tasks }),
    configuration,
  }).command;

const valueAfter = (command: readonly string[], flag: string): string | undefined =>
  command.includes(flag) ? command[command.indexOf(flag) + 1] : undefined;

describe('vllmDefinition', () => {
  it('shards the model across every pinned card', () => {
    const command = renderContainer(vllmDefinition, whisperInput).command;

    expect(command[command.indexOf('--tensor-parallel-size') + 1]).toBe('2');
  });

  it('splits the pinned cards between the pipeline stages, sharding each stage across its share', () => {
    const command = renderContainer(vllmDefinition, {
      ...whisperInput,
      configuration: { pipelineParallelSize: 2 },
      pins: { cpu: false, gpus: FOUR_GPUS },
    }).command;

    expect(valueAfter(command, '--tensor-parallel-size')).toBe('2');
    expect(valueAfter(command, '--pipeline-parallel-size')).toBe('2');
  });

  it('shards across every pinned card in one stage where the stages are unset', () => {
    const command = renderContainer(vllmDefinition, { ...whisperInput, pins: { cpu: false, gpus: FOUR_GPUS } }).command;

    expect(valueAfter(command, '--tensor-parallel-size')).toBe('4');
    expect(command).not.toContain('--pipeline-parallel-size');
  });

  it('passes no tensor parallel size where the stages do not divide the pinned cards', () => {
    const command = renderContainer(vllmDefinition, {
      ...whisperInput,
      configuration: { pipelineParallelSize: 3 },
      pins: { cpu: false, gpus: FOUR_GPUS },
    }).command;

    expect(command).not.toContain('--tensor-parallel-size');
  });

  it('passes no tensor parallel size where no card is pinned', () => {
    const command = renderContainer(vllmDefinition, { ...whisperInput, pins: { cpu: true, gpus: [] } }).command;

    expect(command).not.toContain('--tensor-parallel-size');
  });

  it('passes its declared memory share on every launch', () => {
    const command = renderContainer(vllmDefinition, whisperInput).command;

    expect(command[command.indexOf('--gpu-memory-utilization') + 1]).toBe('0.92');
  });

  it('runs offline, so a missing file fails the launch rather than downloading', () => {
    expect(renderContainer(vllmDefinition, whisperInput).environment).toMatchObject({ HF_HUB_OFFLINE: '1' });
  });

  it("gives the engine the start timeout to start in, so Modelfleet's own deadline ends a slow start", () => {
    const readyTimeout = (configuration: Record<string, unknown>): string | undefined =>
      renderContainer(vllmDefinition, { ...whisperInput, configuration }).environment.VLLM_ENGINE_READY_TIMEOUT_S;

    expect(readyTimeout({})).toBe('600');
    expect(readyTimeout({ startTimeoutSeconds: 3600 })).toBe('3600');
    expect(readyTimeout({ startTimeoutSeconds: null })).toBeUndefined();
  });

  it('is sized by its memory share of each pinned card', () => {
    const estimate = backendFor(BackendId.VLLM).sizeVram({
      model: buildEstimatedModel(),
      companions: [],
      configuration: { gpuMemoryUtilization: 0.25 },
      deviceCount: 2,
      devices: [
        { deviceKey: FIRST_GPU, totalBytes: 24 * GIB },
        { deviceKey: SECOND_GPU, totalBytes: 48 * GIB },
      ],
    }).estimate;

    expect(estimate).toMatchObject({ computed: true, basis: EstimateBasis.CONFIGURATION, totalBytes: 18 * GIB });
  });

  it('is sized by the whole of each pinned card where the memory share is unset, as vLLM then claims it', () => {
    const estimate = backendFor(BackendId.VLLM).sizeVram({
      model: buildEstimatedModel(),
      companions: [],
      configuration: { gpuMemoryUtilization: null },
      deviceCount: 1,
      devices: [{ deviceKey: FIRST_GPU, totalBytes: 24 * GIB }],
    }).estimate;

    expect(estimate).toMatchObject({ computed: true, basis: EstimateBasis.CONFIGURATION, totalBytes: 24 * GIB });
  });

  it('runs the generating engine for a chat or transcription model, and the pooling one for an embedding model', () => {
    expect(valueAfter(servingTasks([ModelTask.CHAT]), '--runner')).toBe('generate');
    expect(valueAfter(servingTasks([ModelTask.TRANSCRIPTION]), '--runner')).toBe('generate');
    expect(valueAfter(servingTasks([ModelTask.CHAT, ModelTask.TRANSCRIPTION]), '--runner')).toBe('generate');
    expect(valueAfter(servingTasks([ModelTask.EMBEDDING]), '--runner')).toBe('pooling');
  });

  it('launches a transcription model as it did, adding only the generating engine it ran on anyway', () => {
    const before = renderContainer(vllmDefinition, whisperInput).command;
    const transcribing = renderContainer(vllmDefinition, {
      ...whisperInput,
      model: { ...whisperInput.model, tasks: [ModelTask.TRANSCRIPTION] },
    }).command;

    const runnerAt = transcribing.indexOf('--runner');

    expect(transcribing.slice(runnerAt, runnerAt + 2)).toEqual(['--runner', 'generate']);
    expect(transcribing.toSpliced(runnerAt, 2)).toEqual(before);
  });

  it("leaves the engine to vLLM where the model's tasks are unknown", () => {
    expect(servingTasks([])).not.toContain('--runner');
  });

  it('serves chat completions and responses streamed, and embeddings, on OpenAI paths with no mapping', () => {
    expect(vllmDefinition.operations).toMatchObject({
      [BackendOperation.CHAT_COMPLETIONS]: { path: '/v1/chat/completions', streaming: StreamDialect.OPENAI },
      [BackendOperation.RESPONSES]: { path: '/v1/responses', streaming: StreamDialect.OPENAI },
      [BackendOperation.EMBEDDINGS]: { path: '/v1/embeddings', streaming: StreamDialect.NONE },
    });

    expect(Object.values(vllmDefinition.operations).every(operation => operation.mapping === undefined)).toBe(true);
  });

  it('turns tool calls on with the parser the document names, and leaves them off where it names none', () => {
    const command = servingTasks([ModelTask.CHAT], { toolCallParser: 'hermes' });

    expect(command).toContain('--enable-auto-tool-choice');
    expect(valueAfter(command, '--tool-call-parser')).toBe('hermes');
    expect(servingTasks([ModelTask.CHAT])).not.toContain('--enable-auto-tool-choice');
  });

  it('passes a parser name the pinned image does not list, for an image that adds it', () => {
    expect(valueAfter(servingTasks([ModelTask.CHAT], { toolCallParser: 'qwen4' }), '--tool-call-parser')).toBe('qwen4');
  });

  it('refuses a flag that breaks the relay or the probe, in the spellings vLLM reads it by', () => {
    const result = validateConfiguration(vllmDefinition.declaration, {
      extraFlags: [
        '--api-key secret',
        '--api_key secret',
        '--api-ke secret',
        '--config serve.yaml',
        '--ssl-keyfile key.pem',
        '--uds /tmp/vllm.sock',
        '--headless',
        '--model /models/other',
        '--tokens-only',
        '--api-key.value secret',
        '--enable-log-requests',
        '--kv-cache-memory-bytes 8G',
        '--api-server-count 2',
      ],
    });

    expect(result.issues.map(issue => issue.message)).toEqual([
      'extraFlags[0] sets --api-key, which breaks how Modelfleet runs this backend',
      'extraFlags[1] sets --api_key, which breaks how Modelfleet runs this backend',
      'extraFlags[2] sets --api-ke (read as --api-key), which breaks how Modelfleet runs this backend',
      'extraFlags[3] sets --config, which breaks how Modelfleet runs this backend',
      'extraFlags[4] sets --ssl-keyfile, which breaks how Modelfleet runs this backend',
      'extraFlags[5] sets --uds, which breaks how Modelfleet runs this backend',
      'extraFlags[6] sets --headless, which breaks how Modelfleet runs this backend',
      'extraFlags[7] sets --model, which breaks how Modelfleet runs this backend',
      'extraFlags[8] sets --tokens-only, which breaks how Modelfleet runs this backend',
      'extraFlags[9] sets --api-key.value (read as --api-key), which breaks how Modelfleet runs this backend',
    ]);
  });

  it('passes --tokenizer as its own flag, not as an abbreviation of the Tokenizer mode field', () => {
    const result = validateConfiguration(vllmDefinition.declaration, {
      extraFlags: ['--tokenizer /models/x', '--tokenizer-m auto'],
    });

    expect(result.issues.map(issue => issue.message)).toEqual([
      'extraFlags[1] sets --tokenizer-m (read as --tokenizer-mode), which the Tokenizer mode setting passes',
    ]);
  });

  it("refuses a field's or the argv's flag by its underscore spelling, short alias or negation", () => {
    const result = validateConfiguration(vllmDefinition.declaration, {
      extraFlags: [
        '--tensor_parallel_size 4',
        '-tp 4',
        '--max_model_len 8',
        '-pp 3',
        '-q awq',
        '-qawq',
        '--no-enforce-eager',
        '--no-enable-prefix-caching',
        '--device-memory-utilization 0.5',
        '--default-chat-template-kwargs.enable_thinking false',
        '-O3',
        '--no-exclude-tools-when-tool-choice-none',
      ],
    });

    expect(result.issues.map(issue => issue.message)).toEqual([
      'extraFlags[0] sets --tensor_parallel_size, which Modelfleet passes itself',
      'extraFlags[1] sets -tp, which Modelfleet passes itself',
      'extraFlags[2] sets --max_model_len, which the Context length setting passes',
      'extraFlags[3] sets -pp, which the Pipeline stages setting passes',
      'extraFlags[4] sets -q, which the Quantisation setting passes',
      'extraFlags[5] sets -qawq (read as -q), which the Quantisation setting passes',
      'extraFlags[6] sets --no-enforce-eager, which the Eager mode setting passes',
      'extraFlags[7] sets --no-enable-prefix-caching, which the Prefix caching setting passes',
      'extraFlags[8] sets --device-memory-utilization, which the GPU memory share setting passes',
      'extraFlags[9] sets --default-chat-template-kwargs.enable_thinking (read as --default-chat-template-kwargs), ' +
        'which the Chat template arguments setting passes',
      'extraFlags[10] sets -O3 (read as -O), which the Optimisation level setting passes',
      'extraFlags[11] sets --no-exclude-tools-when-tool-choice-none, which the Hide tools when none chosen setting ' +
        'passes',
    ]);
  });

  it('refuses the API key variable, the keep-alive past a dead engine, and the variable a field writes', () => {
    const result = validateConfiguration(vllmDefinition.declaration, {
      environment: {
        VLLM_API_KEY: 'secret',
        VLLM_KEEP_ALIVE_ON_ENGINE_DEATH: '1',
        VLLM_ALLOW_LONG_MAX_MODEL_LEN: '1',
        VLLM_LOGGING_LEVEL: 'DEBUG',
      },
    });

    expect(result.issues.map(issue => issue.message)).toEqual([
      'environment.VLLM_API_KEY is reserved by Modelfleet for this backend',
      'environment.VLLM_KEEP_ALIVE_ON_ENGINE_DEATH is reserved by Modelfleet for this backend',
      'environment.VLLM_ALLOW_LONG_MAX_MODEL_LEN is reserved by Modelfleet for this backend',
    ]);
  });

  it('refuses an empty parser, chat template or template arguments, which vLLM refuses at start', () => {
    const result = validateConfiguration(vllmDefinition.declaration, {
      toolCallParser: '',
      reasoningParser: '',
      chatTemplate: '',
      defaultChatTemplateKwargs: '',
    });

    expect(result.issues.map(issue => `${issue.field}: ${issue.reason}`)).toEqual([
      'chatTemplate: belowMinimum',
      'defaultChatTemplateKwargs: belowMinimum',
      'toolCallParser: belowMinimum',
      'reasoningParser: belowMinimum',
    ]);
  });

  it('passes the speculative method and draft tokens the document sets', () => {
    const command = servingTasks([ModelTask.CHAT], { speculativeMethod: 'mtp', speculativeTokens: 2 });

    expect(valueAfter(command, '--spec-method')).toBe('mtp');
    expect(valueAfter(command, '--spec-tokens')).toBe('2');
  });

  it('passes the reasoning parser, chat template arguments and batch tokens the document sets', () => {
    const command = servingTasks([ModelTask.CHAT], {
      reasoningParser: 'qwen3',
      defaultChatTemplateKwargs: '{"enable_thinking": false}',
      maxNumBatchedTokens: 4096,
    });

    expect(valueAfter(command, '--reasoning-parser')).toBe('qwen3');
    expect(valueAfter(command, '--default-chat-template-kwargs')).toBe('{"enable_thinking": false}');
    expect(valueAfter(command, '--max-num-batched-tokens')).toBe('4096');
  });

  it('trusts remote code and skips the multimodal encoders only where the document turns them on', () => {
    const command = servingTasks([ModelTask.CHAT], { trustRemoteCode: true, languageModelOnly: true });

    expect(command).toContain('--trust-remote-code');
    expect(command).toContain('--language-model-only');
    expect(servingTasks([ModelTask.CHAT])).not.toContain('--trust-remote-code');
    expect(servingTasks([ModelTask.CHAT], { trustRemoteCode: false })).not.toContain('--trust-remote-code');
  });

  it('passes -1 for a context length that takes the most the cache holds', () => {
    expect(valueAfter(servingTasks([ModelTask.CHAT], { maxModelLen: -1 }), '--max-model-len')).toBe('-1');
  });

  it('launches the fields a Qwen MoE on 4 GPUs needs at 2 tensor x 2 pipeline with MTP 2, with no extra flags', () => {
    const command = renderContainer(vllmDefinition, {
      ...whisperInput,
      model: buildModelMetadata({ architecture: null, tasks: [ModelTask.CHAT] }),
      pins: { cpu: false, gpus: FOUR_GPUS },
      configuration: {
        pipelineParallelSize: 2,
        speculativeMethod: 'mtp',
        speculativeTokens: 2,
        trustRemoteCode: true,
        toolCallParser: 'qwen3_coder',
        reasoningParser: 'qwen3',
        kvCacheDtype: 'fp8',
        maxNumSeqs: 16,
        maxNumBatchedTokens: 4096,
      },
    }).command;

    expect(command.join(' ')).toContain('--tensor-parallel-size 2');
    expect(command.join(' ')).toContain('--pipeline-parallel-size 2');
    expect(command.join(' ')).toContain('--spec-method mtp --spec-tokens 2');
    expect(command).not.toContain('--speculative-config');
  });

  it('passes the context length, quantisation, cache type, prefix caching and chat template the document sets', () => {
    const command = servingTasks([ModelTask.CHAT], {
      maxModelLen: 32_768,
      quantization: 'fp8',
      kvCacheDtype: 'fp8_e4m3',
      enablePrefixCaching: false,
      chatTemplate: '{{ messages }}',
    });

    expect(valueAfter(command, '--max-model-len')).toBe('32768');
    expect(valueAfter(command, '--quantization')).toBe('fp8');
    expect(valueAfter(command, '--kv-cache-dtype')).toBe('fp8_e4m3');
    expect(command).toContain('--no-enable-prefix-caching');
    expect(servingTasks([ModelTask.CHAT], { enablePrefixCaching: true })).toContain('--enable-prefix-caching');
    expect(valueAfter(command, '--chat-template')).toBe('{{ messages }}');
  });
});
