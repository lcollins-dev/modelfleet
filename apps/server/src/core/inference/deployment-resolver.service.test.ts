import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ModelTask } from '@libs/agent-protocol';
import {
  BackendId,
  BackendOperation,
  definitionFor,
  ModelFormat,
  ProjectorModality,
  StreamDialect,
} from '@libs/backends';
import { backendFor, IBackend } from '@libs/backends/runtime';
import { ActivationPolicy } from '@libs/dto';

import { Deployment } from '../deployment/entities/deployment.entity';

import { DeploymentService } from '../deployment/deployment.service';
import { ModelReferenceService } from '../model/model-reference.service';
import { DeploymentResolverService, ResolutionRefusal } from './deployment-resolver.service';

import { buildModel } from '@/test/model.factory';

vi.mock('@libs/backends/runtime', async importActual => {
  const actual = await importActual<typeof import('@libs/backends/runtime')>();

  return { ...actual, backendFor: vi.fn(actual.backendFor) };
});

/** llama.cpp's definition serving only `operations`, so the rest of the rule still reads a whole definition. */
const servingOnly = (operations: object): IBackend =>
  ({ definition: { ...definitionFor(BackendId.LLAMA_CPP), operations } }) as unknown as IBackend;

const buildDeployment = (tasks: ModelTask[] = [], format = ModelFormat.GGUF): Deployment => {
  const deployment = new Deployment({
    name: 'chat-8b',
    modelId: 1,
    presetId: null,
    backend: BackendId.LLAMA_CPP,
    activationPolicy: ActivationPolicy.ON_DEMAND,
    description: null,
    schemaVersion: 1,
    document: '',
    configuration: {},
    configurationRevision: 'rev',
  });

  deployment.model = buildModel({ detectedTasks: tasks, format });

  return deployment;
};

describe('DeploymentResolverService', () => {
  let deploymentService: {
    findAll: ReturnType<typeof vi.fn>;
    findByName: ReturnType<typeof vi.fn>;
    getBackend: ReturnType<typeof vi.fn>;
    resolveConfiguration: ReturnType<typeof vi.fn>;
  };
  let modelReferenceService: { projectorModalities: ReturnType<typeof vi.fn> };
  let deploymentResolverService: DeploymentResolverService;

  beforeEach(() => {
    vi.mocked(backendFor).mockReset();

    deploymentService = {
      findAll: vi.fn().mockResolvedValue([]),
      findByName: vi.fn().mockResolvedValue(buildDeployment()),
      getBackend: vi.fn().mockReturnValue(BackendId.LLAMA_CPP),
      resolveConfiguration: vi.fn().mockReturnValue({ configuration: {} }),
    };
    modelReferenceService = { projectorModalities: vi.fn().mockResolvedValue([]) };

    deploymentResolverService = new DeploymentResolverService(
      deploymentService as unknown as DeploymentService,
      modelReferenceService as unknown as ModelReferenceService
    );
  });

  it('carries the backend, its capabilities and its mapping', async () => {
    const result = await deploymentResolverService.resolve('chat-8b', BackendOperation.CHAT_COMPLETIONS);

    expect(result.refusal).toBeNull();
    expect(result.resolved?.backend).toBe(BackendId.LLAMA_CPP);
    expect(result.resolved?.capability.path).toBe('/v1/chat/completions');
    expect(typeof result.resolved?.mapping.chatCompletions?.request).toBe('function');
  });

  it('finds every deployment whose backend serves the operation, and no other', async () => {
    const speaking = buildDeployment();

    speaking.name = 'tts-1b';
    deploymentService.findAll.mockResolvedValue([buildDeployment(), speaking]);
    vi.mocked(backendFor)
      .mockReturnValueOnce(servingOnly({}))
      .mockReturnValueOnce(servingOnly({ [BackendOperation.SPEECH]: { path: '/v1/audio/speech' } }));

    const serving = await deploymentResolverService.findServing(BackendOperation.SPEECH);

    expect(serving.map(resolved => resolved.deployment.name)).toEqual(['tts-1b']);
  });

  it('finds a deployment of a model whose tasks are unknown for any operation its backend serves', async () => {
    deploymentService.findAll.mockResolvedValue([buildDeployment()]);
    vi.mocked(backendFor).mockReturnValueOnce(servingOnly({ [BackendOperation.SPEECH]: { path: '/v1/audio/speech' } }));

    const serving = await deploymentResolverService.findServing(BackendOperation.SPEECH);

    expect(serving.map(resolved => resolved.deployment.name)).toEqual(['chat-8b']);
  });

  it('refuses a name matching no deployment', async () => {
    deploymentService.findByName.mockResolvedValue(null);

    const result = await deploymentResolverService.resolve('nothing-here', BackendOperation.CHAT_COMPLETIONS);

    expect(result.resolved).toBeNull();
    expect(result.refusal).toBe(ResolutionRefusal.UNKNOWN_MODEL);
  });

  it('refuses an operation the resolved backend does not serve', async () => {
    vi.mocked(backendFor).mockReturnValue(
      servingOnly({ [BackendOperation.CHAT_COMPLETIONS]: { path: '/v1/chat/completions' } })
    );

    const result = await deploymentResolverService.resolve('chat-8b', BackendOperation.EMBEDDINGS);

    expect(result.resolved).toBeNull();
    expect(result.refusal).toBe(ResolutionRefusal.UNSUPPORTED_OPERATION);
  });

  it('serves a model whose tasks are unknown every operation its backend serves', async () => {
    const result = await deploymentResolverService.resolve('chat-8b', BackendOperation.TRANSCRIPTION);

    expect(result.resolved?.capability.path).toBe('/v1/audio/transcriptions');
  });

  it('refuses embeddings to a chat model, though the backend serves them', async () => {
    deploymentService.findByName.mockResolvedValue(buildDeployment([ModelTask.CHAT]));

    const result = await deploymentResolverService.resolve('chat-8b', BackendOperation.EMBEDDINGS);

    expect(result.refusal).toBe(ResolutionRefusal.UNSUPPORTED_OPERATION);
  });

  it("serves an admin's tasks over the ones the scans read", async () => {
    const deployment = buildDeployment([ModelTask.CHAT]);

    deployment.model = buildModel({ detectedTasks: [ModelTask.CHAT], assignedTasks: [ModelTask.EMBEDDING] });
    deploymentService.findByName.mockResolvedValue(deployment);

    const embeddings = await deploymentResolverService.resolve('chat-8b', BackendOperation.EMBEDDINGS);
    const chat = await deploymentResolverService.resolve('chat-8b', BackendOperation.CHAT_COMPLETIONS);

    expect(embeddings.refusal).toBeNull();
    expect(chat.refusal).toBe(ResolutionRefusal.UNSUPPORTED_OPERATION);
  });

  it('refuses chat to a deployment whose model transcribes, though the backend serves chat', async () => {
    deploymentService.findByName.mockResolvedValue(buildDeployment([ModelTask.TRANSCRIPTION]));

    const result = await deploymentResolverService.resolve('whisper', BackendOperation.CHAT_COMPLETIONS);

    expect(result.resolved).toBeNull();
    expect(result.refusal).toBe(ResolutionRefusal.UNSUPPORTED_OPERATION);
  });

  describe('a vLLM deployment of a transcription model', () => {
    beforeEach(() => {
      deploymentService.findByName.mockResolvedValue(
        buildDeployment([ModelTask.TRANSCRIPTION], ModelFormat.SAFETENSORS)
      );
      deploymentService.getBackend.mockReturnValue(BackendId.VLLM);
    });

    it('serves translation on its own path, refusing a stream and the subtitle formats vLLM cannot write', async () => {
      const result = await deploymentResolverService.resolve('whisper', BackendOperation.TRANSLATION);

      expect(result.resolved?.capability).toEqual({
        path: '/v1/audio/translations',
        responseFormats: ['json', 'text', 'verbose_json'],
        streaming: StreamDialect.NONE,
      });
    });

    it('refuses chat, which a model that only transcribes cannot answer', async () => {
      const result = await deploymentResolverService.resolve('whisper', BackendOperation.CHAT_COMPLETIONS);

      expect(result.refusal).toBe(ResolutionRefusal.UNSUPPORTED_OPERATION);
    });
  });

  describe('a vLLM deployment', () => {
    beforeEach(() => {
      deploymentService.getBackend.mockReturnValue(BackendId.VLLM);
    });

    it.each([BackendOperation.CHAT_COMPLETIONS, BackendOperation.RESPONSES])(
      'serves %s to a chat model, and refuses it to an embedding model',
      async operation => {
        deploymentService.findByName.mockResolvedValue(buildDeployment([ModelTask.CHAT], ModelFormat.SAFETENSORS));
        expect((await deploymentResolverService.resolve('qwen', operation)).resolved?.backend).toBe(BackendId.VLLM);

        deploymentService.findByName.mockResolvedValue(buildDeployment([ModelTask.EMBEDDING], ModelFormat.SAFETENSORS));
        expect((await deploymentResolverService.resolve('qwen', operation)).refusal).toBe(
          ResolutionRefusal.UNSUPPORTED_OPERATION
        );
      }
    );

    it('serves embeddings to an embedding model, and refuses them to a chat model', async () => {
      deploymentService.findByName.mockResolvedValue(buildDeployment([ModelTask.EMBEDDING], ModelFormat.SAFETENSORS));
      expect(
        (await deploymentResolverService.resolve('bge', BackendOperation.EMBEDDINGS)).resolved?.capability
      ).toEqual({ path: '/v1/embeddings', responseFormats: null, streaming: StreamDialect.NONE });

      deploymentService.findByName.mockResolvedValue(buildDeployment([ModelTask.CHAT], ModelFormat.SAFETENSORS));
      expect((await deploymentResolverService.resolve('bge', BackendOperation.EMBEDDINGS)).refusal).toBe(
        ResolutionRefusal.UNSUPPORTED_OPERATION
      );
    });

    it('refuses as misconfigured a model whose tasks no one launch serves together, as a save would', async () => {
      deploymentService.findByName.mockResolvedValue(
        buildDeployment([ModelTask.CHAT, ModelTask.EMBEDDING], ModelFormat.SAFETENSORS)
      );

      for (const operation of [BackendOperation.CHAT_COMPLETIONS, BackendOperation.EMBEDDINGS]) {
        expect((await deploymentResolverService.resolve('qwen', operation)).refusal).toBe(
          ResolutionRefusal.MISCONFIGURED
        );
      }
    });

    it('refuses as misconfigured a model in a format vLLM cannot load', async () => {
      deploymentService.findByName.mockResolvedValue(buildDeployment([ModelTask.CHAT], ModelFormat.GGUF));

      expect((await deploymentResolverService.resolve('qwen', BackendOperation.CHAT_COMPLETIONS)).refusal).toBe(
        ResolutionRefusal.MISCONFIGURED
      );
    });
  });

  it('serves transcription from a chat model where the deployment names an audio projector', async () => {
    deploymentService.findByName.mockResolvedValue(buildDeployment([ModelTask.CHAT]));
    modelReferenceService.projectorModalities.mockResolvedValue([ProjectorModality.AUDIO]);

    const result = await deploymentResolverService.resolve('asr-0.6b', BackendOperation.TRANSCRIPTION);

    expect(result.resolved?.capability.path).toBe('/v1/audio/transcriptions');
  });

  it('refuses transcription to a chat model where the deployment names only a vision projector', async () => {
    deploymentService.findByName.mockResolvedValue(buildDeployment([ModelTask.CHAT]));
    modelReferenceService.projectorModalities.mockResolvedValue([ProjectorModality.VISION]);

    const result = await deploymentResolverService.resolve('vision-8b', BackendOperation.TRANSCRIPTION);

    expect(result.refusal).toBe(ResolutionRefusal.UNSUPPORTED_OPERATION);
  });

  describe('speech from a llama.cpp deployment', () => {
    const withProjector = (...modalities: ProjectorModality[]): void => {
      modelReferenceService.projectorModalities.mockResolvedValue(modalities);
    };

    it('is served beside a projector that speaks, in the formats llama-server writes', async () => {
      deploymentService.findByName.mockResolvedValue(buildDeployment([ModelTask.CHAT]));
      withProjector(ProjectorModality.AUDIO, ProjectorModality.SPEECH);

      const result = await deploymentResolverService.resolve('omni-2b', BackendOperation.SPEECH);

      expect(result.resolved?.capability).toMatchObject({
        path: '/v1/audio/speech',
        responseFormats: ['wav', 'pcm'],
        streaming: StreamDialect.NONE,
      });
    });

    it.each([
      ['a chat model', [ModelTask.CHAT]],
      ['a model whose tasks are unknown', []],
      ['a speech model', [ModelTask.SPEECH]],
    ])('is refused to %s beside a projector that only hears', async (_, tasks) => {
      deploymentService.findByName.mockResolvedValue(buildDeployment(tasks));
      withProjector(ProjectorModality.AUDIO);

      const result = await deploymentResolverService.resolve('text-8b', BackendOperation.SPEECH);

      expect(result.refusal).toBe(ResolutionRefusal.UNSUPPORTED_OPERATION);
    });

    it('leaves a text model whose tasks are unknown out of the deployments that speak', async () => {
      deploymentService.findAll.mockResolvedValue([buildDeployment([])]);
      modelReferenceService.projectorModalities.mockResolvedValue([]);

      await expect(deploymentResolverService.findServing(BackendOperation.SPEECH)).resolves.toEqual([]);
    });
  });

  describe('rerank from a llama.cpp deployment', () => {
    const withReranking = (reranking: boolean): void => {
      deploymentService.resolveConfiguration.mockReturnValue({ configuration: { reranking } });
    };

    it('is served to a reranker with reranking on, relayed without a mapping', async () => {
      deploymentService.findByName.mockResolvedValue(buildDeployment([ModelTask.RERANK]));
      withReranking(true);

      const result = await deploymentResolverService.resolve('bge-reranker', BackendOperation.RERANK);

      expect(result.resolved?.capability).toMatchObject({ path: '/v1/rerank', streaming: StreamDialect.NONE });
      expect(result.resolved?.capability.mapping).toBeUndefined();
    });

    it('refuses a reranker with reranking off as misconfigured, since it can serve nothing', async () => {
      deploymentService.findByName.mockResolvedValue(buildDeployment([ModelTask.RERANK]));
      withReranking(false);

      const result = await deploymentResolverService.resolve('bge-reranker', BackendOperation.RERANK);

      expect(result.refusal).toBe(ResolutionRefusal.MISCONFIGURED);
    });

    it('is refused to a model whose tasks are unknown with reranking off, which still serves chat', async () => {
      withReranking(false);

      const result = await deploymentResolverService.resolve('chat-8b', BackendOperation.RERANK);

      expect(result.refusal).toBe(ResolutionRefusal.UNSUPPORTED_OPERATION);
    });

    it('is refused to an embedding model with reranking on', async () => {
      deploymentService.findByName.mockResolvedValue(buildDeployment([ModelTask.EMBEDDING]));
      withReranking(true);

      const result = await deploymentResolverService.resolve('nomic-embed', BackendOperation.RERANK);

      expect(result.refusal).toBe(ResolutionRefusal.UNSUPPORTED_OPERATION);
    });

    it('is served to a model whose tasks are unknown with reranking on', async () => {
      withReranking(true);

      const result = await deploymentResolverService.resolve('bge-reranker', BackendOperation.RERANK);

      expect(result.refusal).toBeNull();
    });

    it.each([BackendOperation.EMBEDDINGS, BackendOperation.CHAT_COMPLETIONS])(
      'leaves a reranker refused %s',
      async operation => {
        deploymentService.findByName.mockResolvedValue(buildDeployment([ModelTask.RERANK]));
        withReranking(true);

        const result = await deploymentResolverService.resolve('bge-reranker', operation);

        expect(result.refusal).toBe(ResolutionRefusal.UNSUPPORTED_OPERATION);
      }
    );
  });
});
