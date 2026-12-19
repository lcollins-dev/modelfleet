import { BackendId } from '../backend-id';
import { kokoroDefinition } from '../backends/kokoro/definition';
import { whisperCppDefinition } from '../backends/whisper-cpp/definition';
import { GIB, ImageVariant } from '../definition';
import { IContainerInput } from '../runtime';
import { buildContainerInput, buildModelMetadata } from './container.factory';

const GPU = 'GPU-11111111-2222-3333-4444-555555555555';
const SECOND_GPU = 'GPU-66666666-7777-8888-9999-000000000000';

/** The container snapshots and each backend's own tests render these, so a change here reaches both. */
const BACKEND_INPUTS: Record<BackendId, Partial<IContainerInput>> = {
  [BackendId.LLAMA_CPP]: {
    configuration: {
      contextSize: 8192,
      parallel: 4,
      flashAttn: 'on',
      extraFlags: ['--mirostat', '2'],
    },
    image: 'ghcr.io/ggml-org/llama.cpp:server-cuda-v1.2.0',
  },

  [BackendId.VLLM]: {
    servedModel: 'whisper',
    weights: { hostPath: '/srv/models/huggingface/openai/whisper-large-v3' },
    pins: { cpu: false, gpus: [GPU, SECOND_GPU] },
    image: 'vllm/vllm-openai:v0.35.0',
  },

  [BackendId.VLLM_OMNI]: {
    servedModel: 'qwen-tts',
    model: buildModelMetadata({ architecture: 'qwen3_tts' }),
    weights: { hostPath: '/srv/models/huggingface/Qwen/Qwen3-TTS-12Hz-0.6B-CustomVoice' },
    pins: { cpu: false, gpus: [GPU] },
    gpuTotalBytes: new Map([[GPU, 24 * GIB]]),
    image: 'vllm/vllm-omni:v0.34.0',
  },

  [BackendId.WHISPER_CPP]: {
    servedModel: 'whisper-large',
    weights: { hostPath: '/srv/models/ggml-large-v3.bin' },
    configuration: { threads: 8, extraFlags: ['--no-fallback'] },
    image: whisperCppDefinition.images[ImageVariant.CUDA],
  },

  [BackendId.KOKORO]: {
    servedModel: 'kokoro-voice',
    weights: { hostPath: '/srv/models/Kokoro-82M' },
    image: kokoroDefinition.images[ImageVariant.CUDA],
  },
};

export const buildBackendInput = (backend: BackendId, overrides: Partial<IContainerInput> = {}): IContainerInput =>
  buildContainerInput({ ...BACKEND_INPUTS[backend], ...overrides });
