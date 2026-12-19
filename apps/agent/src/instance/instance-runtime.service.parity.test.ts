import { Test } from '@nestjs/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { DesiredInstance } from '@libs/agent-protocol';
import { BackendId, definitionFor, ModelTask } from '@libs/backends';
import { BACKEND_LABEL, INSTANCE_LABEL } from '@libs/backends/runtime';

import { ConfigService } from '@/config/config.service';
import { ContainerService, IInstanceContainer } from '@/docker/container.service';
import { InstanceEndpointService } from '@/instance/instance-endpoint.service';
import { InstanceRuntimeService } from '@/instance/instance-runtime.service';
import { ReadinessService } from '@/instance/readiness.service';
import { ShardGrouperService } from '@/model/scan/shard-grouper.service';
import { buildDesiredInstance, TEST_DEVICE_KEY, TEST_INSTANCE_KEY } from '@/test/instance.factory';

const CONTAINER_ID = 'c0ffee';
const NETWORK = 'modelfleet-instances';
const GIB = 1024 ** 3;

const SECOND_DEVICE_KEY = 'GPU-99999999-8888-7777-6666-555555555555';

/** Reverse-sorted, so a body that sorted the cards instead of keeping pin order would show it. */
const TWO_GPUS = [SECOND_DEVICE_KEY, TEST_DEVICE_KEY];

const GPU_TOTALS = new Map([
  [TEST_DEVICE_KEY, 24 * GIB],
  [SECOND_DEVICE_KEY, 24 * GIB],
]);

const SPLIT_DIR = '/srv/models/Qwen';
const SPLIT_FIRST = `${SPLIT_DIR}/Qwen-Q4_K_M-00001-OF-00003.GGUF`;
const SPLIT_SECOND = `${SPLIT_DIR}/Qwen-Q4_K_M-00002-OF-00003.GGUF`;
const SPLIT_SECOND_TARGET = '/srv/models/blobs/sha256-2222';

const PROJECTOR_PATH = '/srv/models/gemma-3-4b/mmproj-F16.gguf';
const DRAFT_PATH = '/srv/models/llama-3-1b/model.gguf';

let realPaths = new Map<string, string>();

vi.mock('node:fs/promises', () => ({
  realpath: (path: string) => Promise.resolve(realPaths.get(path) ?? path),
}));

const configService = {
  modelDirs: ['/srv/models'],
  instanceNetwork: NETWORK,
  instanceLogTailLines: 20,
} as unknown as ConfigService;

const BASELINES: Record<BackendId, Partial<DesiredInstance>> = {
  [BackendId.LLAMA_CPP]: {},
  [BackendId.VLLM]: {
    weightsPath: '/srv/models/huggingface/Qwen/Qwen3-8B',
    model: { ...buildDesiredInstance().model, architecture: 'qwen3', tasks: [ModelTask.CHAT] },
    configuration: {},
    image: 'vllm/vllm-openai:v0.35.0',
  },
  [BackendId.VLLM_OMNI]: {
    weightsPath: '/srv/models/huggingface/Qwen/Qwen3-TTS-12Hz-0.6B-CustomVoice',
    model: { ...buildDesiredInstance().model, architecture: 'qwen3_tts', tasks: [ModelTask.SPEECH] },
    configuration: {},
    image: 'vllm/vllm-omni:v0.34.0',
  },
  [BackendId.WHISPER_CPP]: {
    weightsPath: '/srv/models/whisper/ggml-large-v3.bin',
    model: { ...buildDesiredInstance().model, architecture: 'whisper', tasks: [ModelTask.TRANSCRIPTION] },
    configuration: {},
    image: 'ghcr.io/ggml-org/whisper.cpp:main-cuda',
  },
  [BackendId.KOKORO]: {
    weightsPath: '/srv/models/huggingface/hexgrad/Kokoro-82M',
    model: { ...buildDesiredInstance().model, architecture: 'kokoro', tasks: [ModelTask.SPEECH] },
    configuration: {},
    image: 'ghcr.io/remsky/kokoro-fastapi-gpu:v0.10.0',
  },
};

const STOP_GRACE_SECONDS: Record<BackendId, number> = {
  [BackendId.LLAMA_CPP]: 30,
  [BackendId.VLLM]: 30,
  [BackendId.VLLM_OMNI]: 30,
  [BackendId.WHISPER_CPP]: 10,
  [BackendId.KOKORO]: 10,
};

const MULTI_DEVICE = new Set([BackendId.LLAMA_CPP, BackendId.VLLM]);

/** A body here changes only where a backend is meant to launch with different Docker settings. */
describe.each(Object.values(BackendId))('the container the agent creates for %s', backend => {
  let containerService: {
    listInstances: ReturnType<typeof vi.fn>;
    create: ReturnType<typeof vi.fn>;
    start: ReturnType<typeof vi.fn>;
    stopAndRemove: ReturnType<typeof vi.fn>;
    hasImage: ReturnType<typeof vi.fn>;
    ensureNetwork: ReturnType<typeof vi.fn>;
  };
  let instanceRuntimeService: InstanceRuntimeService;

  const desired = (overrides: Partial<DesiredInstance> = {}): DesiredInstance =>
    buildDesiredInstance({ backend, ...BASELINES[backend], ...overrides });

  const createdBody = async (instance: DesiredInstance): Promise<unknown> => {
    await instanceRuntimeService.start(instance, GPU_TOTALS);

    expect(containerService.create).toHaveBeenCalledTimes(1);

    return containerService.create.mock.calls[0][0];
  };

  beforeEach(async () => {
    realPaths = new Map();

    containerService = {
      listInstances: vi.fn().mockResolvedValue([]),
      create: vi.fn().mockResolvedValue(CONTAINER_ID),
      start: vi.fn().mockResolvedValue(undefined),
      stopAndRemove: vi.fn().mockResolvedValue(undefined),
      hasImage: vi.fn().mockResolvedValue(true),
      ensureNetwork: vi.fn().mockResolvedValue(undefined),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        InstanceRuntimeService,
        { provide: ConfigService, useValue: configService },
        { provide: ContainerService, useValue: containerService },
        {
          provide: ReadinessService,
          useValue: { isReady: vi.fn(), watch: vi.fn(), forget: vi.fn(), changes: vi.fn() },
        },
        InstanceEndpointService,
        ShardGrouperService,
      ],
    }).compile();

    instanceRuntimeService = moduleRef.get(InstanceRuntimeService);
  });

  it('on one GPU with the image the server named', async () => {
    expect(await createdBody(desired())).toMatchSnapshot();
  });

  it.runIf(MULTI_DEVICE.has(backend))('on two GPUs, in the order they were pinned', async () => {
    expect(await createdBody(desired({ pins: { cpu: false, gpus: TWO_GPUS } }))).toMatchSnapshot();
  });

  it.runIf(definitionFor(backend).images.cpu !== undefined)(
    "on the CPU alone, with the backend's own image where the server named none",
    async () => {
      expect(await createdBody(desired({ pins: { cpu: true, gpus: [] }, image: null }))).toMatchSnapshot();
    }
  );

  it.runIf(backend === BackendId.LLAMA_CPP)(
    'from an upper-case split set with a linked shard, a projector and a draft model',
    async () => {
      realPaths.set(SPLIT_SECOND, SPLIT_SECOND_TARGET);

      const instance = desired({
        weightsPath: SPLIT_FIRST,
        companionPaths: [
          { field: 'mmproj', path: PROJECTOR_PATH },
          { field: 'draftModel', path: DRAFT_PATH },
        ],
        configuration: { contextSize: 8192, mmproj: 'projector-fingerprint', draftModel: 'draft-fingerprint' },
      });

      expect(await createdBody(instance)).toMatchSnapshot();
    }
  );

  it('creates the container with the grace period the backend declares, which a stop then leaves to Docker', async () => {
    expect(await createdBody(desired())).toEqual(expect.objectContaining({ StopTimeout: STOP_GRACE_SECONDS[backend] }));

    const running: IInstanceContainer = {
      id: CONTAINER_ID,
      labels: { [INSTANCE_LABEL]: TEST_INSTANCE_KEY, [BACKEND_LABEL]: backend },
      running: true,
      startedAt: new Date(),
      exitCode: null,
      addresses: {},
    };

    containerService.listInstances.mockResolvedValue([running]);

    await instanceRuntimeService.stop(TEST_INSTANCE_KEY);

    expect(containerService.stopAndRemove).toHaveBeenCalledWith(CONTAINER_ID);
  });
});
