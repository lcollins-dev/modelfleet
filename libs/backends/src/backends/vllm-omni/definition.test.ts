import { describe, expect, it } from 'vitest';

import { BackendId } from '../../backend-id';
import { validateConfiguration } from '../../configuration';
import { BackendOperation, GIB, readinessPasses } from '../../definition';
import { EstimateBasis, IContainerInput, backendFor, renderContainer } from '../../runtime';
import { buildBackendInput } from '../../test/backend-input.factory';
import { buildEstimatedModel, buildModelMetadata } from '../../test/container.factory';
import { vllmOmniDefinition } from './definition';

const GPU = 'GPU-11111111-2222-3333-4444-555555555555';

const SHARE_KEY = 'gpu_memory_utilization';

const EAGER_KEY = 'enforce_eager';

const qwenInput = buildBackendInput(BackendId.VLLM_OMNI);

const stageOverrides = (input: IContainerInput): unknown => {
  const command = renderContainer(vllmOmniDefinition, input).command;
  const index = command.indexOf('--stage-overrides');

  return index === -1 ? undefined : JSON.parse(command[index + 1]);
};

const architectureInput = (architecture: string, configuration: Record<string, unknown> = {}): IContainerInput => ({
  ...qwenInput,
  model: buildModelMetadata({ architecture }),
  configuration,
});

describe('vllmOmniDefinition', () => {
  it("refuses vLLM's relay-breaking flags and API key variable, and its own argv flag by any spelling", () => {
    const result = validateConfiguration(vllmOmniDefinition.declaration, {
      extraFlags: ['--api-key secret', '--init_timeout 60', '--no-trust-remote-code', '--stage-overrides {}'],
      environment: { VLLM_API_KEY: 'secret' },
    });

    expect(result.issues.map(issue => issue.message)).toEqual([
      'environment.VLLM_API_KEY is reserved by Modelfleet for this backend',
      'extraFlags[0] sets --api-key, which breaks how Modelfleet runs this backend',
      'extraFlags[1] sets --init_timeout, which Modelfleet passes itself',
      'extraFlags[2] sets --no-trust-remote-code, which the Trust remote code setting passes',
    ]);
  });

  it('starts vllm serve itself, since the image clears the entrypoint, in its multi-stage mode', () => {
    const specification = renderContainer(vllmOmniDefinition, qwenInput);

    expect(specification.entrypoint).toEqual(['vllm', 'serve']);
    expect(specification.command.slice(0, 2)).toEqual(['/models/Qwen3-TTS-12Hz-0.6B-CustomVoice', '--omni']);
  });

  it('answers under the deployment name, so a request needs no model rewrite', () => {
    const command = renderContainer(vllmOmniDefinition, qwenInput).command;

    expect(command[command.indexOf('--served-model-name') + 1]).toBe('qwen-tts');
    expect(vllmOmniDefinition.operations[BackendOperation.SPEECH]?.upstreamModel).toBeUndefined();
  });

  it("gives Qwen3-TTS's two stages the same share, its default 12 GiB being half of a 24 GiB card", () => {
    expect(stageOverrides(qwenInput)).toEqual({
      0: { [SHARE_KEY]: 0.25 },
      1: { [SHARE_KEY]: 0.25 },
    });
  });

  it("splits the size in the proportions the pipeline's own config gives its stages", () => {
    expect(stageOverrides(architectureInput('cosyvoice3', { gpuMemoryGib: 12 }))).toEqual({
      0: { [SHARE_KEY]: 0.3333 },
      1: { [SHARE_KEY]: 0.1666 },
    });
  });

  it('scales the fraction to the card the instance landed on', () => {
    const input = { ...qwenInput, gpuTotalBytes: new Map([[GPU, 48 * GIB]]) };

    expect(stageOverrides(input)).toEqual({
      0: { [SHARE_KEY]: 0.125 },
      1: { [SHARE_KEY]: 0.125 },
    });
  });

  it('never passes the flag vLLM-Omni would hand every stage alike', () => {
    expect(renderContainer(vllmOmniDefinition, qwenInput).command).not.toContain('--gpu-memory-utilization');
  });

  it('passes eager mode inside the stage overrides alone, since a pipeline of several stages refuses its flag', () => {
    const input = { ...qwenInput, configuration: { enforceEager: true } };

    expect(renderContainer(vllmOmniDefinition, input).command).not.toContain('--enforce-eager');
    expect(stageOverrides(input)).toEqual({
      0: { [SHARE_KEY]: 0.25, [EAGER_KEY]: true },
      1: { [SHARE_KEY]: 0.25, [EAGER_KEY]: true },
    });
  });

  it('passes the pipeline-wide flags as flags, which every stage may share', () => {
    const input = {
      ...qwenInput,
      configuration: { trustRemoteCode: true, stageInitTimeout: 600 },
    };
    const command = renderContainer(vllmOmniDefinition, input).command;

    expect(command).toContain('--trust-remote-code');
    expect(command[command.indexOf('--stage-init-timeout') + 1]).toBe('600');
  });

  it("gives the pipeline the start timeout to start in, so Modelfleet's own deadline ends a slow start", () => {
    const initTimeout = (configuration: Record<string, unknown>): string[] => {
      const command = renderContainer(vllmOmniDefinition, { ...qwenInput, configuration }).command;
      const index = command.indexOf('--init-timeout');

      return index === -1 ? [] : command.slice(index, index + 2);
    };

    expect(initTimeout({})).toEqual(['--init-timeout', '900']);
    expect(initTimeout({ startTimeoutSeconds: 3600 })).toEqual(['--init-timeout', '3600']);
    expect(initTimeout({ startTimeoutSeconds: null })).toEqual([]);
  });

  it('lists no architecture whose pipeline the image cannot start, since it runs Model Runner V2 alone', () => {
    const architectures = (vllmOmniDefinition.vram.launch?.architectures ?? []).map(entry => entry.architecture);

    for (const architecture of ['fish_omni', 'personaplex', 'vibevoice']) {
      expect(architectures).not.toContain(architecture);
    }
  });

  it("passes no overrides where the document states no size, leaving the pipeline its config's own shares", () => {
    expect(stageOverrides({ ...qwenInput, configuration: { gpuMemoryGib: null } })).toBeUndefined();
  });

  it('refuses to launch a model whose architecture the table lacks, naming it, even with no size stated', () => {
    expect(() => renderContainer(vllmOmniDefinition, architectureInput('qwen2_5_omni'))).toThrow('qwen2_5_omni');
    expect(() =>
      renderContainer(vllmOmniDefinition, architectureInput('qwen2_5_omni', { gpuMemoryGib: null }))
    ).toThrow('qwen2_5_omni');
  });

  it('refuses to launch on a card it has no total for, naming the card', () => {
    expect(() => renderContainer(vllmOmniDefinition, { ...qwenInput, gpuTotalBytes: new Map() })).toThrow(GPU);
  });

  it('lists every stage share within one card, each pipeline together on one card', () => {
    const architectures = vllmOmniDefinition.vram.launch?.architectures ?? [];

    for (const entry of architectures) {
      expect(entry.shares.reduce((total, share) => total + share, 0)).toBeLessThanOrEqual(1);
    }

    expect(architectures.map(entry => entry.architecture)).toContain('qwen3_tts');
  });

  it('runs offline, so a missing file fails the launch rather than downloading', () => {
    expect(renderContainer(vllmOmniDefinition, qwenInput).environment).toMatchObject({ HF_HUB_OFFLINE: '1' });
  });

  it('refuses aac, which vLLM-Omni cannot write', () => {
    expect(vllmOmniDefinition.operations[BackendOperation.SPEECH]?.responseFormats).not.toContain('aac');
  });

  it('passes the probe on any 200, since it listens only once every stage is up', () => {
    expect(readinessPasses(vllmOmniDefinition.readiness.probe, { status: 200, body: undefined })).toBe(true);
    expect(readinessPasses(vllmOmniDefinition.readiness.probe, { status: 503, body: undefined })).toBe(false);
  });

  it('is sized at the GiB it states, whatever the card', () => {
    const estimate = backendFor(BackendId.VLLM_OMNI).sizeVram({
      model: buildEstimatedModel(),
      companions: [],
      configuration: { gpuMemoryGib: 10 },
      deviceCount: 1,
      devices: [{ deviceKey: GPU, totalBytes: 80 * GIB }],
    }).estimate;

    expect(estimate).toMatchObject({ computed: true, basis: EstimateBasis.CONFIGURATION, totalBytes: 10 * GIB });
  });
});
