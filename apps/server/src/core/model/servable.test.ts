import { describe, expect, it } from 'vitest';

import { BackendId, ModelFormat, ModelTask, ModelType, ProjectorModality } from '@libs/backends';

import { deploymentProblem } from './servable';
import { buildModel } from '@/test/model.factory';

const BARE = { projectors: [], configuration: {} };

describe('deploymentProblem', () => {
  it('serves a model', () => {
    expect(deploymentProblem(buildModel({ type: ModelType.MODEL }), BackendId.LLAMA_CPP, BARE)).toBeNull();
  });

  it('refuses a draft model, which only drafts for another', () => {
    expect(deploymentProblem(buildModel({ type: ModelType.DRAFT }), BackendId.LLAMA_CPP, BARE)).toBe(
      'A draft model drafts tokens for another model. It cannot be deployed on its own'
    );
  });

  it('refuses a format the backend does not load', () => {
    expect(deploymentProblem(buildModel({ name: 'Qwen3-8B', format: ModelFormat.GGUF }), BackendId.VLLM, BARE)).toBe(
      'Qwen3-8B uses GGUF format. vllm only supports safetensors'
    );
  });

  const safetensors = (detectedTasks: ModelTask[]) =>
    buildModel({ name: 'Qwen3-8B', format: ModelFormat.SAFETENSORS, detectedTasks });

  it('names every task where the backend serves none of them', () => {
    expect(deploymentProblem(safetensors([ModelTask.SPEECH]), BackendId.VLLM, BARE)).toBe(
      'Qwen3-8B has the speech task, which this vllm deployment cannot serve'
    );
    expect(
      deploymentProblem(
        buildModel({
          name: 'Qwen3-8B',
          format: ModelFormat.GGML,
          detectedTasks: [ModelTask.CHAT, ModelTask.EMBEDDING],
        }),
        BackendId.WHISPER_CPP,
        BARE
      )
    ).toBe('Qwen3-8B has the chat and embedding tasks, which this whisper.cpp deployment cannot serve');
  });

  it('names the tasks one deployment cannot serve together', () => {
    expect(
      deploymentProblem(
        safetensors([ModelTask.CHAT, ModelTask.TRANSCRIPTION, ModelTask.EMBEDDING]),
        BackendId.VLLM,
        BARE
      )
    ).toBe('Qwen3-8B has the chat, transcription, and embedding tasks. One vllm deployment serves only one of them');
  });

  it('takes tasks the backend serves, and a model whose tasks are unknown', () => {
    expect(deploymentProblem(safetensors([ModelTask.CHAT, ModelTask.SPEECH]), BackendId.VLLM, BARE)).toBeNull();
    expect(deploymentProblem(safetensors([]), BackendId.VLLM, BARE)).toBeNull();
  });

  it('serves speech on llama.cpp only beside a projector that speaks', () => {
    const speech = buildModel({ name: 'OuteTTS-1.0', format: ModelFormat.GGUF, detectedTasks: [ModelTask.SPEECH] });

    expect(deploymentProblem(speech, BackendId.LLAMA_CPP, BARE)).toBe(
      'OuteTTS-1.0 has the speech task, which this llama.cpp deployment cannot serve'
    );
    expect(
      deploymentProblem(speech, BackendId.LLAMA_CPP, { projectors: [ProjectorModality.SPEECH], configuration: {} })
    ).toBeNull();
  });
});
