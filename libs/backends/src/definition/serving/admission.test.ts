import { describe, expect, it } from 'vitest';

import { llamaCppDefinition } from '../../backends/llama-cpp/definition';
import { vllmOmniDefinition } from '../../backends/vllm-omni/definition';
import { vllmDefinition } from '../../backends/vllm/definition';
import { BackendFieldType } from '../../configuration';
import { ModelFormat, ModelTask, ProjectorModality } from '../../model';
import { DevicePresentation, ContainerSettings } from '../launch/container';
import {
  ModelRefusal,
  PlacementAdmission,
  modelRefusals,
  projectorAdmits,
  resolveImage,
  servesOperation,
  settingAdmits,
  taskArgv,
  tasksAdmit,
} from './admission';
import { BackendOperation, OperationDefinition, StreamDialect } from './operation';
import { PinsRefusalReason } from './pins-refusal';

describe('tasksAdmit', () => {
  it.each([
    [ModelTask.CHAT, BackendOperation.CHAT_COMPLETIONS, true],
    [ModelTask.CHAT, BackendOperation.RESPONSES, true],
    [ModelTask.CHAT, BackendOperation.EMBEDDINGS, false],
    [ModelTask.CHAT, BackendOperation.TRANSCRIPTION, false],
    [ModelTask.EMBEDDING, BackendOperation.EMBEDDINGS, true],
    [ModelTask.EMBEDDING, BackendOperation.CHAT_COMPLETIONS, false],
    [ModelTask.EMBEDDING, BackendOperation.RESPONSES, false],
    [ModelTask.EMBEDDING, BackendOperation.RERANK, false],
    [ModelTask.RERANK, BackendOperation.RERANK, true],
    [ModelTask.RERANK, BackendOperation.EMBEDDINGS, false],
    [ModelTask.RERANK, BackendOperation.CHAT_COMPLETIONS, false],
    [ModelTask.CHAT, BackendOperation.RERANK, false],
    [ModelTask.TRANSCRIPTION, BackendOperation.CHAT_COMPLETIONS, false],
    [ModelTask.TRANSCRIPTION, BackendOperation.EMBEDDINGS, false],
    [ModelTask.TRANSCRIPTION, BackendOperation.TRANSCRIPTION, true],
    [ModelTask.TRANSCRIPTION, BackendOperation.TRANSLATION, true],
    [ModelTask.TRANSCRIPTION, BackendOperation.SPEECH, false],
    [ModelTask.SPEECH, BackendOperation.SPEECH, true],
    [ModelTask.SPEECH, BackendOperation.TRANSCRIPTION, false],
    [ModelTask.SPEECH, BackendOperation.CHAT_COMPLETIONS, false],
  ])('answers %s for %s with %s', (task, operation, admitted) => {
    expect(tasksAdmit([task], operation)).toBe(admitted);
  });

  it.each(Object.values(BackendOperation))('admits %s for a model whose tasks are unknown', operation => {
    expect(tasksAdmit([], operation)).toBe(true);
  });

  it('admits what any of several tasks admits, and nothing none of them does', () => {
    const omni = [ModelTask.CHAT, ModelTask.TRANSCRIPTION, ModelTask.SPEECH];

    expect(tasksAdmit(omni, BackendOperation.CHAT_COMPLETIONS)).toBe(true);
    expect(tasksAdmit(omni, BackendOperation.TRANSCRIPTION)).toBe(true);
    expect(tasksAdmit(omni, BackendOperation.SPEECH)).toBe(true);
    expect(tasksAdmit(omni, BackendOperation.EMBEDDINGS)).toBe(false);
  });

  it('adds transcription to the tasks of a model deployed beside an audio projector', () => {
    expect(tasksAdmit([ModelTask.CHAT], BackendOperation.TRANSCRIPTION, [ProjectorModality.AUDIO])).toBe(true);
    expect(tasksAdmit([ModelTask.CHAT], BackendOperation.TRANSLATION, [ProjectorModality.AUDIO])).toBe(true);
    expect(
      tasksAdmit([ModelTask.CHAT], BackendOperation.TRANSCRIPTION, [ProjectorModality.VISION, ProjectorModality.AUDIO])
    ).toBe(true);
  });

  it('adds nothing beside a projector that cannot hear, or for an operation hearing does not give', () => {
    expect(tasksAdmit([ModelTask.CHAT], BackendOperation.TRANSCRIPTION, [ProjectorModality.VISION])).toBe(false);
    expect(tasksAdmit([ModelTask.EMBEDDING], BackendOperation.SPEECH, [ProjectorModality.AUDIO])).toBe(false);
  });

  it('adds speech, and nothing else, beside a speaking projector', () => {
    expect(tasksAdmit([ModelTask.CHAT], BackendOperation.SPEECH, [ProjectorModality.SPEECH])).toBe(true);
    expect(tasksAdmit([ModelTask.CHAT], BackendOperation.TRANSCRIPTION, [ProjectorModality.SPEECH])).toBe(false);
  });
});

describe('projectorAdmits', () => {
  const operation: OperationDefinition = { path: '/speak', responseFormats: null, streaming: StreamDialect.NONE };
  const projected: OperationDefinition = { ...operation, projector: ProjectorModality.SPEECH };

  it('takes any deployment where the operation names no projector', () => {
    expect(projectorAdmits(operation, [])).toBe(true);
  });

  it('takes only a deployment whose projector has the modality the operation names', () => {
    expect(projectorAdmits(projected, [ProjectorModality.AUDIO, ProjectorModality.SPEECH])).toBe(true);
    expect(projectorAdmits(projected, [ProjectorModality.VISION, ProjectorModality.AUDIO])).toBe(false);
    expect(projectorAdmits(projected, [])).toBe(false);
  });
});

describe('settingAdmits', () => {
  const operation: OperationDefinition = { path: '/v1/rerank', responseFormats: null, streaming: StreamDialect.NONE };
  const switched: OperationDefinition = { ...operation, setting: 'reranking' };

  it('takes any deployment where the operation names no setting', () => {
    expect(settingAdmits(llamaCppDefinition, operation, {})).toBe(true);
  });

  it.each([
    [{ reranking: true }, true],
    [{ reranking: false }, false],
    [{ reranking: null }, false],
    [{}, false],
  ])('takes a deployment configured %j as %s', (configuration, admitted) => {
    expect(settingAdmits(llamaCppDefinition, switched, configuration)).toBe(admitted);
  });

  it('reads the declared default where the deployment leaves the setting out', () => {
    const declaration = {
      ...llamaCppDefinition.declaration,
      fields: llamaCppDefinition.declaration.fields.map(field =>
        field.type === BackendFieldType.BOOLEAN && field.name === 'reranking' ? { ...field, default: true } : field
      ),
    };

    expect(settingAdmits({ ...llamaCppDefinition, declaration }, switched, {})).toBe(true);
  });
});

const settings = (multiDevice: boolean, cpuOffload: boolean): ContainerSettings => ({
  multiDevice,
  cpuOffload,
  devicePresentation: DevicePresentation.DEVICE_REQUEST,
  stopGraceSeconds: 10,
  sharedMemoryBytes: 0,
});

describe('PlacementAdmission', () => {
  const admission = (multiDevice: boolean, cpuOffload: boolean) =>
    new PlacementAdmission({ ...llamaCppDefinition, container: settings(multiDevice, cpuOffload) });
  const pins = (count: number) => ({ cpu: false, gpus: ['GPU-a', 'GPU-b', 'GPU-c', 'GPU-d'].slice(0, count) });

  it('refuses several cards to a backend that runs on one', () => {
    expect(admission(false, true).pinsRefusal(pins(2))).toEqual({ reason: PinsRefusalReason.SEVERAL_DEVICES });
  });

  it('refuses the CPU beside a card to a backend that cannot offload', () => {
    expect(admission(true, false).pinsRefusal({ cpu: true, gpus: ['GPU-a'] })).toEqual({
      reason: PinsRefusalReason.CPU_BESIDE_DEVICES,
    });
  });

  it('takes the CPU alone, or one card alone, whatever the backend', () => {
    expect(admission(false, false).pinsRefusal({ cpu: true, gpus: [] })).toBeNull();
    expect(admission(false, false).pinsRefusal(pins(1))).toBeNull();
  });

  it('takes several cards and the CPU together for a backend that offloads across cards', () => {
    expect(admission(true, true).pinsRefusal({ cpu: true, gpus: ['GPU-a', 'GPU-b'] })).toBeNull();
  });

  it('names the field a launch divides the pinned cards by where its value does not divide them', () => {
    const vllm = new PlacementAdmission(vllmDefinition);

    const refusal = vllm.refusal(pins(4), { pipelineParallelSize: 3 });

    expect(refusal?.reason).toBe(PinsRefusalReason.UNDIVIDED_GPUS);
    expect(refusal?.reason === PinsRefusalReason.UNDIVIDED_GPUS && refusal.field.name).toBe('pipelineParallelSize');
    expect(vllm.refusal(pins(2), { pipelineParallelSize: 4 })?.reason).toBe(PinsRefusalReason.UNDIVIDED_GPUS);
  });

  it('takes a value that divides the pinned cards, an unset one, and any value on the CPU alone', () => {
    const vllm = new PlacementAdmission(vllmDefinition);

    expect(vllm.refusal(pins(4), { pipelineParallelSize: 2 })).toBeNull();
    expect(vllm.refusal(pins(3), {})).toBeNull();
    expect(vllm.refusal({ cpu: true, gpus: [] }, { pipelineParallelSize: 3 })).toBeNull();
  });

  it('takes any value on a backend whose launch divides the pinned cards by none', () => {
    expect(new PlacementAdmission(llamaCppDefinition).refusal(pins(4), { parallel: 3 })).toBeNull();
  });

  it('names a device field whose GPU position is past the pinned cards', () => {
    const llamaCpp = new PlacementAdmission(llamaCppDefinition);
    const refusal = llamaCpp.refusal(pins(2), { mmprojDevice: 2 });

    expect(refusal?.reason).toBe(PinsRefusalReason.UNPINNED_DEVICE);
    expect(refusal !== null && 'field' in refusal && refusal.field.name).toBe('mmprojDevice');
    expect(llamaCpp.refusal(pins(2), { mmprojDevice: 1, draftDevice: 'host' })).toBeNull();
  });

  it('names a device field set to a GPU position on a CPU-only placement', () => {
    const llamaCpp = new PlacementAdmission(llamaCppDefinition);

    expect(llamaCpp.refusal({ cpu: true, gpus: [] }, { draftDevice: 0 })?.reason).toBe(
      PinsRefusalReason.DEVICE_WITHOUT_GPUS
    );
    expect(llamaCpp.refusal({ cpu: true, gpus: [] }, {})).toBeNull();
  });

  it('admits a device field keeping its work in RAM on a CPU-only placement', () => {
    expect(
      new PlacementAdmission(llamaCppDefinition).refusal({ cpu: true, gpus: [] }, { draftDevice: 'host' })
    ).toBeNull();
  });

  it('refuses the pins before it reads the configuration', () => {
    const single = new PlacementAdmission({ ...vllmDefinition, container: settings(false, false) });

    expect(single.refusal(pins(4), { pipelineParallelSize: 3 })).toEqual({
      reason: PinsRefusalReason.SEVERAL_DEVICES,
    });
  });
});

describe('modelRefusals', () => {
  it('refuses a format the backend does not load', () => {
    expect(modelRefusals(vllmDefinition, { format: ModelFormat.GGUF, architecture: null, tasks: [] })).toEqual([
      ModelRefusal.FORMAT_NOT_SERVED,
    ]);
  });

  it('refuses an architecture the stage table lacks, or a model with none', () => {
    expect(
      modelRefusals(vllmOmniDefinition, { format: ModelFormat.SAFETENSORS, architecture: 'qwen2_5_omni', tasks: [] })
    ).toEqual([ModelRefusal.STAGES_UNLISTED]);
    expect(
      modelRefusals(vllmOmniDefinition, { format: ModelFormat.SAFETENSORS, architecture: null, tasks: [] })
    ).toEqual([ModelRefusal.STAGES_UNLISTED]);
  });

  it('lists every refusal that applies', () => {
    expect(modelRefusals(vllmOmniDefinition, { format: ModelFormat.GGUF, architecture: 'llama', tasks: [] })).toEqual([
      ModelRefusal.FORMAT_NOT_SERVED,
      ModelRefusal.STAGES_UNLISTED,
    ]);
  });

  it('admits a listed architecture, and any architecture where the backend writes no stage shares', () => {
    expect(
      modelRefusals(vllmOmniDefinition, { format: ModelFormat.SAFETENSORS, architecture: 'qwen3_tts', tasks: [] })
    ).toEqual([]);
    expect(
      modelRefusals(vllmDefinition, { format: ModelFormat.SAFETENSORS, architecture: 'qwen2_5_omni', tasks: [] })
    ).toEqual([]);
  });
});

describe('modelRefusals on tasks', () => {
  const safetensors = (
    tasks: ModelTask[]
  ): { format: ModelFormat; architecture: string | null; tasks: ModelTask[] } => ({
    format: ModelFormat.SAFETENSORS,
    architecture: null,
    tasks,
  });

  it('refuses a model whose tasks admit none of the operations the backend serves', () => {
    expect(modelRefusals(vllmDefinition, safetensors([ModelTask.SPEECH]))).toEqual([ModelRefusal.TASKS_NOT_SERVED]);
  });

  it('admits a model with any task the backend serves, and a model whose tasks are unknown', () => {
    expect(modelRefusals(vllmDefinition, safetensors([ModelTask.CHAT]))).toEqual([]);
    expect(modelRefusals(vllmDefinition, safetensors([ModelTask.EMBEDDING]))).toEqual([]);
    expect(modelRefusals(vllmDefinition, safetensors([ModelTask.CHAT, ModelTask.SPEECH]))).toEqual([]);
    expect(modelRefusals(vllmDefinition, safetensors([]))).toEqual([]);
  });

  it('refuses a model whose tasks need launch arguments one launch cannot pass together', () => {
    expect(modelRefusals(vllmDefinition, safetensors([ModelTask.CHAT, ModelTask.EMBEDDING]))).toEqual([
      ModelRefusal.TASKS_APART,
    ]);
  });

  it('admits tasks that need the same launch arguments', () => {
    expect(modelRefusals(vllmDefinition, safetensors([ModelTask.CHAT, ModelTask.TRANSCRIPTION]))).toEqual([]);
  });

  it('serves a task whose operation needs a projector only beside one', () => {
    const speech = { format: ModelFormat.GGUF, architecture: null, tasks: [ModelTask.SPEECH] };

    expect(modelRefusals(llamaCppDefinition, speech)).toEqual([ModelRefusal.TASKS_NOT_SERVED]);
    expect(
      modelRefusals(llamaCppDefinition, speech, { projectors: [ProjectorModality.SPEECH], configuration: {} })
    ).toEqual([]);
  });
});

describe('servesOperation', () => {
  const bare = { projectors: [], configuration: {} };

  it('serves an operation the backend defines and the tasks admit', () => {
    expect(servesOperation(vllmDefinition, [ModelTask.EMBEDDING], BackendOperation.EMBEDDINGS, bare)).toBe(true);
    expect(servesOperation(vllmDefinition, [ModelTask.CHAT], BackendOperation.EMBEDDINGS, bare)).toBe(false);
    expect(servesOperation(vllmDefinition, [ModelTask.SPEECH], BackendOperation.SPEECH, bare)).toBe(false);
  });

  it('serves an operation that needs a projector only beside it', () => {
    expect(
      servesOperation(llamaCppDefinition, [], BackendOperation.SPEECH, {
        projectors: [ProjectorModality.AUDIO],
        configuration: {},
      })
    ).toBe(false);
    expect(
      servesOperation(llamaCppDefinition, [], BackendOperation.SPEECH, {
        projectors: [ProjectorModality.SPEECH],
        configuration: {},
      })
    ).toBe(true);
  });

  it('serves an operation that needs a setting only where the deployment turns it on', () => {
    const reranker = { format: ModelFormat.GGUF, architecture: null, tasks: [ModelTask.RERANK] };

    expect(servesOperation(llamaCppDefinition, reranker.tasks, BackendOperation.RERANK, bare)).toBe(false);
    expect(modelRefusals(llamaCppDefinition, reranker)).toEqual([ModelRefusal.TASKS_NOT_SERVED]);
    expect(modelRefusals(llamaCppDefinition, reranker, { projectors: [], configuration: { reranking: true } })).toEqual(
      []
    );
  });
});

describe('taskArgv', () => {
  it("passes a set the model's tasks share once", () => {
    expect(taskArgv(vllmDefinition, [ModelTask.CHAT, ModelTask.TRANSCRIPTION])).toEqual([['--runner', 'generate']]);
  });

  it('passes nothing for tasks that name no set', () => {
    expect(taskArgv(vllmDefinition, [])).toEqual([]);
    expect(taskArgv(vllmDefinition, [ModelTask.SPEECH])).toEqual([]);
    expect(taskArgv(llamaCppDefinition, [ModelTask.CHAT, ModelTask.EMBEDDING])).toEqual([]);
  });

  it('answers null where two tasks name different sets', () => {
    expect(taskArgv(vllmDefinition, [ModelTask.EMBEDDING, ModelTask.CHAT])).toBeNull();
  });
});

describe('resolveImage', () => {
  const cpu = { cpu: true, gpus: [] };
  const card = { cpu: false, gpus: ['GPU-0'] };

  it("takes the document's image wherever it names one", () => {
    expect(resolveImage(vllmOmniDefinition, { image: 'mine:latest' }, cpu)).toBe('mine:latest');
  });

  it("takes the definition's image for the placement's variant where the document names none", () => {
    const images = llamaCppDefinition.images;

    expect(resolveImage(llamaCppDefinition, {}, card)).toBe(images.cuda);
    expect(resolveImage(llamaCppDefinition, { image: '' }, cpu)).toBe(images.cpu);
    expect(resolveImage(llamaCppDefinition, { image: null }, cpu)).toBe(images.cpu);
  });

  it('answers nothing where neither names an image for the variant', () => {
    expect(resolveImage(vllmOmniDefinition, {}, cpu)).toBeNull();
  });
});
