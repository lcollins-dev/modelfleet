import { describe, expect, it } from 'vitest';

import { llamaCppDefinition } from '../backends/llama-cpp/definition';
import { vllmOmniDefinition } from '../backends/vllm-omni/definition';
import { vllmDefinition } from '../backends/vllm/definition';
import { BackendField, BackendFieldType } from '../configuration';
import { LaunchMode } from '../launch';
import { ModelTask } from '../model';
import { BackendDefinition } from './definition';
import { IDefinitionIssue, validateDefinition } from './schema';
import { BackendOperation, StreamDialect } from './serving/operation';
import { StageSharesLaunch, VramDefinition, VramLaunchKind, VramSource } from './vram';

const issuesOf = (overrides: Partial<BackendDefinition>): readonly unknown[] =>
  validateDefinition({ ...llamaCppDefinition, ...overrides }).issues;

const stageShares = (overrides: Partial<StageSharesLaunch> = {}): VramDefinition => ({
  estimate: { source: VramSource.SIZE, gibField: 'gpuMemoryGib' },
  launch: {
    kind: VramLaunchKind.STAGE_SHARES,
    flag: '--stage-overrides',
    shareKey: 'gpu_memory_utilization',
    architectures: [{ architecture: 'qwen3_tts', shares: [0.3, 0.3] }],
    ...overrides,
  },
});

const issuesOfOmni = (overrides: Partial<BackendDefinition>): readonly IDefinitionIssue[] =>
  validateDefinition({ ...vllmOmniDefinition, ...overrides }).issues;

describe('validateDefinition', () => {
  it('answers the definition it parsed where there is no issue', () => {
    expect(validateDefinition(llamaCppDefinition)).toEqual({ definition: llamaCppDefinition, issues: [] });
  });

  it('refuses a device field where the definition names no card for any image', () => {
    const messages = validateDefinition({ ...llamaCppDefinition, deviceNames: undefined }).issues.map(
      issue => issue.message
    );

    expect(messages).toEqual(['needs card names in deviceNames', 'needs card names in deviceNames']);
  });

  it('names an unknown placeholder by its group and element', () => {
    expect(
      issuesOf({
        argv: [
          ['--model', '{{model_path}}'],
          ['--alias', '{{model}}'],
        ],
      })
    ).toEqual([{ path: 'argv[1][1]', message: '{{model}} is not a placeholder' }]);
  });

  it('names a param naming no declared field, in a launch mode group', () => {
    expect(issuesOf({ launchModeArgv: { [LaunchMode.CPU_ONLY]: [['--ctx', '{{param.ctx}}']] } })).toEqual([
      { path: 'launchModeArgv.cpuOnly[0][1]', message: '{{param.ctx}} names no declared field' },
    ]);
  });

  it('names a param naming no declared field, in a task group', () => {
    expect(issuesOf({ taskArgv: { [ModelTask.EMBEDDING]: [['--ctx', '{{param.ctx}}']] } })).toEqual([
      { path: 'taskArgv.embedding[0][1]', message: '{{param.ctx}} names no declared field' },
    ]);
  });

  it.each([
    'NVIDIA_VISIBLE_DEVICES',
    'NVIDIA_DRIVER_CAPABILITIES',
    'CUDA_VISIBLE_DEVICES',
    'HIP_VISIBLE_DEVICES',
    'ROCR_VISIBLE_DEVICES',
  ])('refuses %s, since the renderer owns device presentation', name => {
    expect(issuesOf({ environment: { [name]: 'all' } })).toContainEqual({
      path: `environment.${name}`,
      message: 'is reserved, since the renderer sets the devices an instance sees',
    });
  });

  it('names a placeholder problem in an environment value', () => {
    expect(issuesOf({ environment: { HF_HOME: '{{cache}}' } })).toContainEqual({
      path: 'environment.HF_HOME',
      message: '{{cache}} is not a placeholder',
    });
  });

  it('refuses a field writing a variable the definition sets', () => {
    const fields = llamaCppDefinition.declaration.fields.map(field =>
      field.name === 'contextSize' ? { ...field, flag: undefined, variable: 'HF_HUB_OFFLINE' } : field
    );
    const declaration = { ...llamaCppDefinition.declaration, fields: [...fields] };
    const index = fields.findIndex(field => field.name === 'contextSize');

    expect(issuesOf({ environment: {}, declaration })).toEqual([]);
    expect(
      issuesOf({
        environment: { HF_HUB_OFFLINE: '1' },
        declaration: {
          ...declaration,
          fields: fields.map(field =>
            field.name === 'environment' ? { ...field, reserved: ['HF_HUB_OFFLINE'] } : field
          ),
        },
      })
    ).toEqual([{ path: `declaration.fields[${index}].variable`, message: 'is reserved by the definition' }]);
  });

  it('refuses a placeholder in the entrypoint, which is passed as written', () => {
    expect(issuesOf({ entrypoint: ['/bin/serve', '{{port}}'] })).toEqual([
      { path: 'entrypoint[1]', message: 'is passed as written and cannot contain placeholders' },
    ]);
  });

  it('refuses a configured share read from a field that is not a number', () => {
    expect(issuesOf({ vram: { estimate: { source: VramSource.CONFIGURATION, fractionField: 'flashAttn' } } })).toEqual([
      { path: 'vram.estimate.fractionField', message: 'flashAttn names no declared number field' },
    ]);
  });

  it('refuses a size read from a field not bounded above zero', () => {
    const fields = vllmOmniDefinition.declaration.fields.map(field =>
      field.name === 'gpuMemoryGib' ? { ...field, min: 0 } : field
    );
    const declaration = { ...vllmOmniDefinition.declaration, fields };

    expect(issuesOfOmni({ declaration })).toEqual([
      { path: 'vram.estimate.gibField', message: 'gpuMemoryGib must have a minimum greater than 0' },
    ]);
  });

  it('refuses a stage share above one or a stage list that is empty', () => {
    const vram = stageShares({
      architectures: [
        { architecture: 'qwen3_tts', shares: [1.5] },
        { architecture: 'cosyvoice3', shares: [] },
      ],
    });

    expect(issuesOfOmni({ vram }).map(issue => issue.path)).toEqual([
      'vram.launch.architectures[0].shares[0]',
      'vram.launch.architectures[1].shares',
    ]);
  });

  it('refuses a stage table naming an architecture twice', () => {
    const vram = stageShares({
      architectures: [
        { architecture: 'qwen3_tts', shares: [0.3, 0.3] },
        { architecture: 'qwen3_tts', shares: [0.3] },
      ],
    });

    expect(issuesOfOmni({ vram })).toEqual([
      { path: 'vram.launch.architectures', message: 'names an architecture twice' },
    ]);
  });

  it('refuses a share key that is not a plain snake_case key', () => {
    expect(issuesOfOmni({ vram: stageShares({ shareKey: 'gpu"memory' }) }).map(issue => issue.path)).toEqual([
      'vram.launch.shareKey',
    ]);
  });

  it('refuses a stage share flag that is not a flag', () => {
    expect(issuesOfOmni({ vram: stageShares({ flag: 'stage-overrides' }) }).map(issue => issue.path)).toEqual([
      'vram.launch.flag',
    ]);
  });

  it('refuses stage shares beside an estimate other than a stated size', () => {
    const vram: VramDefinition = { ...stageShares(), estimate: { source: VramSource.NONE } };

    expect(issuesOfOmni({ vram })).toEqual([
      { path: 'vram.launch', message: 'splits a stated size and needs a size estimate' },
    ]);
  });

  it('refuses a stage field naming no declared boolean field', () => {
    const vram = stageShares({
      stageFields: [
        { field: 'eager', key: 'enforce_eager' },
        { field: 'gpuMemoryGib', key: 'enforce_eager' },
      ],
    });

    expect(issuesOfOmni({ vram })).toEqual([
      { path: 'vram.launch.stageFields[0].field', message: 'eager names no declared boolean field' },
      { path: 'vram.launch.stageFields[1].field', message: 'gpuMemoryGib names no declared boolean field' },
    ]);
  });

  it('refuses a stage field that passes a flag of its own, which would reach every stage too', () => {
    const vram = stageShares({ stageFields: [{ field: 'trustRemoteCode', key: 'trust_remote_code' }] });

    expect(issuesOfOmni({ vram })).toEqual([
      { path: 'vram.launch.stageFields[0].field', message: 'trustRemoteCode must pass no flag of its own' },
    ]);
  });

  it('refuses a stage field that sets a variable of its own, which would reach every stage too', () => {
    const { declaration } = vllmOmniDefinition;
    const eager: BackendField = {
      name: 'eager',
      variable: 'EXAMPLE_EAGER',
      label: 'Eager',
      description: 'Runs without graphs.',
      group: 'advanced',
      type: BackendFieldType.BOOLEAN,
    };
    const vram = stageShares({ stageFields: [{ field: 'eager', key: 'enforce_eager' }] });

    expect(issuesOfOmni({ declaration: { ...declaration, fields: [...declaration.fields, eager] }, vram })).toEqual([
      { path: 'vram.launch.stageFields[0].field', message: 'eager must set no variable of its own' },
    ]);
  });

  it('takes no stage share placeholder, since the launch block writes its own flag', () => {
    expect(issuesOfOmni({ argv: [['--stage-overrides', '{{stage_shares}}']] })).toEqual([
      { path: 'argv[0][1]', message: '{{stage_shares}} is not a placeholder' },
    ]);
  });

  it('refuses a voice listing on an operation other than speech', () => {
    const transcription = vllmDefinition.operations[BackendOperation.TRANSCRIPTION];
    const operations = {
      [BackendOperation.TRANSCRIPTION]: transcription && {
        ...transcription,
        voices: { path: '/v1/audio/voices', list: 'voices' },
      },
    };

    expect(validateDefinition({ ...vllmDefinition, operations }).issues).toEqual([
      { path: 'operations.transcription.voices', message: 'is supported only for speech' },
    ]);
  });

  it.each([
    ['names no declared field', 'servesRerank'],
    ['names a field that is not boolean', 'pooling'],
  ])('refuses an operation setting that %s', (_, setting) => {
    const operations = {
      [BackendOperation.RERANK]: { path: '/v1/rerank', responseFormats: null, streaming: StreamDialect.NONE, setting },
    };

    expect(issuesOf({ operations })).toEqual([
      { path: 'operations.rerank.setting', message: `${setting} names no declared boolean field` },
    ]);
  });

  it('names a field whose group the declaration does not list', () => {
    const declaration = { ...llamaCppDefinition.declaration, groups: [] };

    expect(issuesOf({ declaration })[0]).toEqual({
      path: 'declaration.fields[0].group',
      message: 'container is not a listed group',
    });
  });

  it('names a structural failure by its path', () => {
    expect(validateDefinition({ ...llamaCppDefinition, port: '8080' }).issues.map(issue => issue.path)).toEqual([
      'port',
    ]);
  });

  it('refuses a key the format does not have, so nothing is carried that JSON would drop', () => {
    const issues = validateDefinition({ ...llamaCppDefinition, specifyContainer: () => null }).issues;

    expect(issues.map(issue => issue.path)).toEqual(['']);
    expect(issues[0].message).toContain('specifyContainer');
  });

  it('refuses a definition naming no image', () => {
    expect(issuesOf({ images: {} })).toContainEqual({ path: 'images', message: 'must include a cuda or cpu image' });
  });

  it('refuses a definition naming only an image no placement selects', () => {
    expect(issuesOf({ images: { rocm: 'engine:rocm' } })).toContainEqual({
      path: 'images',
      message: 'must include a cuda or cpu image',
    });
  });

  it('refuses a model mount that climbs out with ..', () => {
    expect(issuesOf({ modelMount: '/models/../etc' })).toEqual([
      { path: 'modelMount', message: 'must not climb out with ..' },
    ]);
  });

  it('refuses a weights name that is more than one path segment', () => {
    expect(issuesOf({ weightsName: 'v1_0/../..' })).toEqual([
      { path: 'weightsName', message: 'must be one path segment' },
    ]);
    expect(issuesOf({ weightsName: '.' })).toEqual([{ path: 'weightsName', message: 'must name a file or directory' }]);
    expect(issuesOf({ weightsName: '..' })).toEqual([
      { path: 'weightsName', message: 'must name a file or directory' },
    ]);
  });

  it("refuses a weights name a companion's directory already takes", () => {
    expect(issuesOf({ weightsName: 'mmproj' })).toEqual([
      { path: 'weightsName', message: 'is where the mmproj companion mounts' },
    ]);
  });

  it('refuses an upstream model on a multipart operation, whose form the gateway relays unread', () => {
    const transcription = {
      path: '/v1/audio/transcriptions',
      responseFormats: ['json'],
      streaming: StreamDialect.NONE,
      upstreamModel: 'whisper',
    };

    expect(issuesOf({ operations: { [BackendOperation.TRANSCRIPTION]: transcription } })).toEqual([
      {
        path: 'operations.transcription.upstreamModel',
        message: 'is relayed as a multipart form, which the gateway does not rewrite',
      },
    ]);
  });

  it('refuses a field declared twice', () => {
    const contextSize = llamaCppDefinition.declaration.fields.filter(field => field.name === 'contextSize');
    const fields = [...llamaCppDefinition.declaration.fields, ...contextSize];
    const declaration = { ...llamaCppDefinition.declaration, fields };

    expect(issuesOf({ declaration })).toEqual([
      { path: `declaration.fields[${fields.length - 1}].name`, message: 'contextSize is declared twice' },
    ]);
  });

  it('refuses an environment name that is not a variable name', () => {
    const environment = Object.fromEntries([['HF HOME', '/cache']]);

    expect(issuesOf({ environment }).map(issue => (issue as { path: string }).path)).toContain('environment.HF HOME');
  });

  it('refuses a format version this code does not read', () => {
    const issues = validateDefinition({ ...llamaCppDefinition, formatVersion: 2 }).issues;

    expect(issues.map(issue => issue.path)).toEqual(['formatVersion']);
  });

  it('refuses a configured share read from a field not bounded to a share of each card', () => {
    expect(issuesOf({ vram: { estimate: { source: VramSource.CONFIGURATION, fractionField: 'ropeScale' } } })).toEqual([
      {
        path: 'vram.estimate.fractionField',
        message: 'ropeScale must have a minimum greater than 0 and a maximum of at most 1',
      },
    ]);
  });
});
