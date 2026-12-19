import { describe, expect, it } from 'vitest';

import { BackendId } from '../../backend-id';
import { llamaCppDefinition } from '../../backends/llama-cpp/definition';
import { DEFAULT_START_TIMEOUT_SECONDS } from '../../configuration';
import { BackendDefinition, DevicePresentation } from '../../definition';
import { LaunchMode } from '../../launch';
import { ModelTask } from '../../model';
import { buildBackendInput } from '../../test/backend-input.factory';
import { renderContainer } from './render';
import { BACKEND_LABEL, INSTANCE_LABEL } from './specification';

const GPUS = ['GPU-bbbbbbbb-0000-0000-0000-000000000000', 'GPU-aaaaaaaa-0000-0000-0000-000000000000'];

const FINGERPRINT = 'a'.repeat(64);

const PINNED_ORDER = { CUDA_VISIBLE_DEVICES: buildBackendInput(BackendId.LLAMA_CPP).pins.gpus.join(',') };

const MMPROJ = { field: 'mmproj', hostPath: '/srv/models/mmproj-F16.gguf' };

const MMPROJ_CONTAINER_PATH = '/models/mmproj/mmproj-F16.gguf';

const definitionWith = (overrides: Partial<BackendDefinition>): BackendDefinition => ({
  ...llamaCppDefinition,
  argv: [],
  launchModeArgv: {},
  taskArgv: {},
  ...overrides,
});

const leadingArguments = (
  definition: BackendDefinition,
  input = buildBackendInput(BackendId.LLAMA_CPP)
): readonly string[] => {
  const command = renderContainer(definition, input).command;

  return command.slice(0, command.indexOf('--ctx-size'));
};

describe('renderContainer', () => {
  it('keeps a deployment name holding a space and a placeholder as exactly one element', () => {
    const command = renderContainer(
      llamaCppDefinition,
      buildBackendInput(BackendId.LLAMA_CPP, { servedModel: 'a b {{port}}' })
    ).command;

    expect(command[command.indexOf('--alias') + 1]).toBe('a b {{port}}');
    expect(command.filter(element => element.includes('{{port}}'))).toEqual(['a b {{port}}']);
  });

  it('drops a whole group where any placeholder in it has no value', () => {
    const definition = definitionWith({
      argv: [
        ['--port', '{{port}}'],
        ['--devices', '{{gpu_ids}}', '--tp', '{{gpu_count}}'],
      ],
    });

    expect(
      leadingArguments(definition, buildBackendInput(BackendId.LLAMA_CPP, { pins: { cpu: true, gpus: [] } }))
    ).toEqual(['--port', '8080']);
  });

  it('fills the pinned cards in pin order, and how many there are', () => {
    const definition = definitionWith({ argv: [['--devices', '{{gpu_ids}}', '--tp', '{{gpu_count}}']] });

    expect(
      leadingArguments(definition, buildBackendInput(BackendId.LLAMA_CPP, { pins: { cpu: false, gpus: GPUS } }))
    ).toEqual(['--devices', GPUS.join(','), '--tp', '2']);
  });

  it("writes a device field as the image's name for the card at that position among the pinned cards", () => {
    const command = renderContainer(
      llamaCppDefinition,
      buildBackendInput(BackendId.LLAMA_CPP, {
        pins: { cpu: false, gpus: GPUS },
        configuration: { mmprojDevice: 1, draftDevice: 0 },
      })
    ).command;

    expect(command.slice(command.indexOf('--mmproj-device'), command.indexOf('--mmproj-device') + 2)).toEqual([
      '--mmproj-device',
      'CUDA1',
    ]);
    expect(command.slice(command.indexOf('--spec-draft-device'), command.indexOf('--spec-draft-device') + 2)).toEqual([
      '--spec-draft-device',
      'CUDA0',
    ]);
  });

  it("writes RAM as the backend's own word for no card, and no device past the pinned cards or on the CPU alone", () => {
    const render = (pins: { cpu: boolean; gpus: string[] }, configuration: Record<string, unknown>) =>
      renderContainer(llamaCppDefinition, buildBackendInput(BackendId.LLAMA_CPP, { pins, configuration })).command;

    expect(render({ cpu: false, gpus: GPUS }, { draftDevice: 'host' })).toEqual(
      expect.arrayContaining(['--spec-draft-device', 'none'])
    );
    expect(render({ cpu: false, gpus: GPUS }, { mmprojDevice: 2 })).not.toContain('--mmproj-device');
    expect(render({ cpu: true, gpus: [] }, { mmprojDevice: 0 })).not.toContain('--mmproj-device');
  });

  it("passes the groups the model's tasks name after the launch mode's, and before the declared fields", () => {
    const definition = definitionWith({
      argv: [['--port', '{{port}}']],
      launchModeArgv: { [LaunchMode.GPU_ONLY]: [['--gpu']] },
      taskArgv: { [ModelTask.EMBEDDING]: [['--pooling', '{{param.contextSize}}']] },
    });

    const model = buildBackendInput(BackendId.LLAMA_CPP).model;
    const input = buildBackendInput(BackendId.LLAMA_CPP, { model: { ...model, tasks: [ModelTask.EMBEDDING] } });

    expect(leadingArguments(definition, input)).toEqual(['--port', '8080', '--gpu', '--pooling', '8192']);
  });

  it("passes no task group where the model's tasks are unknown, or name sets that disagree", () => {
    const definition = definitionWith({
      taskArgv: { [ModelTask.CHAT]: [['--generate']], [ModelTask.EMBEDDING]: [['--pooling']] },
    });

    const model = buildBackendInput(BackendId.LLAMA_CPP).model;

    expect(
      leadingArguments(definition, buildBackendInput(BackendId.LLAMA_CPP, { model: { ...model, tasks: undefined } }))
    ).toEqual([]);
    expect(
      leadingArguments(
        definition,
        buildBackendInput(BackendId.LLAMA_CPP, { model: { ...model, tasks: [ModelTask.CHAT, ModelTask.EMBEDDING] } })
      )
    ).toEqual([]);
  });

  it("fills a param with the field's value, its default where the document sets none", () => {
    const definition = definitionWith({ argv: [['--ctx', '{{param.contextSize}}', '--templates', '{{param.jinja}}']] });

    expect(leadingArguments(definition, buildBackendInput(BackendId.LLAMA_CPP, { configuration: {} }))).toEqual([
      '--ctx',
      '4096',
      '--templates',
      'true',
    ]);
  });

  it('drops a param group where the field has neither a value nor a default', () => {
    const definition = definitionWith({ argv: [['--threads', '{{param.threads}}']] });

    expect(leadingArguments(definition)).toEqual([]);
  });

  it('fills a companion with its container path, and drops the group where the document names none', () => {
    const definition = definitionWith({ argv: [['--projector', '{{companion.mmproj}}']] });
    const named = buildBackendInput(BackendId.LLAMA_CPP, {
      companions: [MMPROJ],
      configuration: { mmproj: FINGERPRINT },
    });

    expect(leadingArguments(definition, named)).toEqual(['--projector', MMPROJ_CONTAINER_PATH]);
    expect(leadingArguments(definition)).toEqual([]);
  });

  it('fills the environment, leaving a variable whose placeholder has no value unset', () => {
    const definition = definitionWith({
      environment: { HF_HUB_OFFLINE: '1', SERVED: '{{served_model}}', DEVICES: '{{gpu_ids}}' },
    });
    const input = buildBackendInput(BackendId.LLAMA_CPP, { servedModel: 'chat', pins: { cpu: true, gpus: [] } });

    expect(renderContainer(definition, input).environment).toEqual({ HF_HUB_OFFLINE: '1', SERVED: 'chat' });
  });

  it("adds the document's variables, written as they are, under the definition's own", () => {
    const definition = definitionWith({ environment: { HF_HUB_OFFLINE: '1' } });
    const input = buildBackendInput(BackendId.LLAMA_CPP, {
      configuration: { environment: { HF_TOKEN: '{{port}}', HF_HUB_OFFLINE: '0', CUDA_VISIBLE_DEVICES: '0', BAD: 1 } },
    });

    expect(renderContainer(definition, input).environment).toEqual({
      HF_TOKEN: '{{port}}',
      HF_HUB_OFFLINE: '1',
      ...PINNED_ORDER,
    });
  });

  it('writes a field declaring a variable into the environment rather than the command line', () => {
    const fields = llamaCppDefinition.declaration.fields.map(field =>
      field.name === 'contextSize' ? { ...field, flag: undefined, variable: 'CONTEXT' } : field
    );
    const definition = definitionWith({ declaration: { ...llamaCppDefinition.declaration, fields } });
    const specification = renderContainer(
      definition,
      buildBackendInput(BackendId.LLAMA_CPP, { configuration: { contextSize: 8192 } })
    );

    expect(specification.environment).toEqual({ CONTEXT: '8192', ...PINNED_ORDER });
    expect(specification.command).not.toContain('8192');
  });

  it("replaces the image's entrypoint only where the definition names one", () => {
    const entrypoint = ['/usr/bin/server'];

    expect(renderContainer(definitionWith({ entrypoint }), buildBackendInput(BackendId.LLAMA_CPP)).entrypoint).toEqual(
      entrypoint
    );
    expect(renderContainer(llamaCppDefinition, buildBackendInput(BackendId.LLAMA_CPP))).not.toHaveProperty(
      'entrypoint'
    );
  });

  it('runs the image it is given', () => {
    expect(
      renderContainer(llamaCppDefinition, buildBackendInput(BackendId.LLAMA_CPP, { image: 'engine:pinned' })).image
    ).toBe('engine:pinned');
  });

  it('requests exactly the placement devices in pin order, mounts every file read-only and labels for adoption', () => {
    const input = buildBackendInput(BackendId.LLAMA_CPP, {
      instanceKey: 'inst_42',
      pins: { cpu: false, gpus: GPUS },
      companions: [MMPROJ],
    });
    const specification = renderContainer(llamaCppDefinition, input);

    expect(specification.devices).toEqual(GPUS.map(deviceKey => ({ deviceKey })));
    expect(specification.mounts).toEqual([
      { hostPath: '/srv/models/llama-3-8b/model.gguf', containerPath: '/models/model.gguf', readOnly: true },
      { hostPath: MMPROJ.hostPath, containerPath: MMPROJ_CONTAINER_PATH, readOnly: true },
    ]);
    expect(specification.labels).toEqual({ [INSTANCE_LABEL]: 'inst_42', [BACKEND_LABEL]: 'llama.cpp' });
    expect(specification.port).toBe(llamaCppDefinition.port);
  });

  it("passes the weights at the container path it mounts them on, under the definition's name where it gives one", () => {
    const named = definitionWith({ argv: [['--model', '{{model_path}}']], weightsName: 'v1_0' });

    expect(leadingArguments(definitionWith({ argv: [['--model', '{{model_path}}']] }))).toEqual([
      '--model',
      '/models/model.gguf',
    ]);
    expect(leadingArguments(named)).toEqual(['--model', '/models/v1_0']);
    expect(renderContainer(named, buildBackendInput(BackendId.LLAMA_CPP)).mounts[0].containerPath).toBe('/models/v1_0');
  });

  it('mounts a split set under the names llama.cpp derives from its first shard, and passes the first', () => {
    const input = buildBackendInput(BackendId.LLAMA_CPP, {
      weights: {
        hostPath: '/srv/models/Qwen/Qwen-00001-OF-00003.GGUF',
        set: { base: 'Qwen', rest: ['/srv/models/blobs/sha256-2222', '/srv/models/Qwen/Qwen-00003-OF-00003.GGUF'] },
      },
    });
    const specification = renderContainer(llamaCppDefinition, input);

    expect(specification.mounts.map(mount => mount.containerPath)).toEqual([
      '/models/Qwen-00001-of-00003.gguf',
      '/models/Qwen-00002-of-00003.gguf',
      '/models/Qwen-00003-of-00003.gguf',
    ]);
    expect(specification.command).toEqual(expect.arrayContaining(['--model', '/models/Qwen-00001-of-00003.gguf']));
  });

  it("lists the pinned cards in pin order in CUDA's variable, last, where the definition orders by pin", () => {
    const specification = renderContainer(
      llamaCppDefinition,
      buildBackendInput(BackendId.LLAMA_CPP, { pins: { cpu: false, gpus: GPUS } })
    );

    expect(Object.entries(specification.environment).at(-1)).toEqual(['CUDA_VISIBLE_DEVICES', GPUS.join(',')]);
    expect(
      renderContainer(llamaCppDefinition, buildBackendInput(BackendId.LLAMA_CPP, { pins: { cpu: true, gpus: [] } }))
        .environment
    ).toEqual({});
  });

  it('shows the cards by variable rather than a device request where the definition presents them that way', () => {
    const container = { ...llamaCppDefinition.container, devicePresentation: DevicePresentation.ENVIRONMENT };
    const specification = renderContainer(
      definitionWith({ container }),
      buildBackendInput(BackendId.LLAMA_CPP, { pins: { cpu: false, gpus: GPUS } })
    );

    expect(specification.devices).toEqual([]);
    expect(specification.environment).toEqual({ NVIDIA_VISIBLE_DEVICES: GPUS.join(',') });
  });

  it("resolves the definition's image for the placement where the server named none", () => {
    const cpuOnly = buildBackendInput(BackendId.LLAMA_CPP, {
      image: null,
      configuration: {},
      pins: { cpu: true, gpus: [] },
    });

    expect(renderContainer(llamaCppDefinition, cpuOnly).image).toBe(llamaCppDefinition.images.cpu);
    expect(renderContainer(llamaCppDefinition, { ...cpuOnly, configuration: { image: 'mine:latest' } }).image).toBe(
      'mine:latest'
    );
    expect(() => renderContainer(definitionWith({ images: { cuda: 'engine:cuda' } }), cpuOnly)).toThrow(
      'The llama.cpp backend has no cpu image, and the server named none'
    );
  });

  it("carries the definition's probe, the configured start timeout, shared memory and stop grace", () => {
    const specification = renderContainer(
      llamaCppDefinition,
      buildBackendInput(BackendId.LLAMA_CPP, { configuration: {} })
    );

    expect(specification.readiness).toEqual({
      probe: llamaCppDefinition.readiness.probe,
      startTimeoutMs: DEFAULT_START_TIMEOUT_SECONDS * 1000,
    });
    expect(
      renderContainer(
        llamaCppDefinition,
        buildBackendInput(BackendId.LLAMA_CPP, { configuration: { startTimeoutSeconds: 90 } })
      ).readiness.startTimeoutMs
    ).toBe(90_000);
    expect(specification.sharedMemoryBytes).toBe(llamaCppDefinition.container.sharedMemoryBytes);
    expect(specification.stopGraceSeconds).toBe(llamaCppDefinition.container.stopGraceSeconds);
  });
});
