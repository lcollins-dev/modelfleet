import { BadRequestException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock, MockInstance } from 'vitest';

import { ModelFormat, ModelTask, ModelType, ProjectorModality } from '@libs/agent-protocol';
import { BackendId } from '@libs/backends';
import {
  ActivationPolicy,
  ConfigurationDocument,
  ConfigurationSource,
  EventPartyType,
  EventSeverity,
  EventType,
} from '@libs/dto';

import { Deployment } from '@/core/deployment/entities/deployment.entity';

import { ConfigurationRevisionService } from '@/core/configuration/configuration-revision.service';
import { ConfigurationValueService } from '@/core/configuration/configuration-value.service';
import { ConfigurationService } from '@/core/configuration/configuration.service';
import {
  EffectiveConfigurationService,
  IEffectiveConfiguration,
  IEffectiveConfigurationEntry,
} from '@/core/configuration/effective-configuration.service';
import { DeploymentService, IDeploymentDefinition } from '@/core/deployment/deployment.service';
import { EventService } from '@/core/event/event.service';
import { ModelReferenceService } from '@/core/model/model-reference.service';
import { ModelService } from '@/core/model/model.service';
import { PresetService } from '@/core/preset/preset.service';

import { ModelUsageRegistry } from '@/core/model/model-usage.registry';
import { PresetReferenceRegistry } from '@/core/preset/preset-reference.registry';
import { buildDeployment, TEST_DEPLOYMENT_ID as DEPLOYMENT_ID } from '@/test/deployment.factory';
import { TEST_API_KEY_ACTOR, TEST_USER_ACTOR } from '@/test/event-actor.factory';
import { buildModel, TEST_MODEL_ID as MODEL_ID } from '@/test/model.factory';
import { buildPreset, TEST_PRESET_ID as PRESET_ID } from '@/test/preset.factory';
import { issuePathsFrom } from '@/test/validation';

vi.mock('typeorm-transactional', () => {
  const transactionalDecorator = () => () => undefined;
  return { Transactional: transactionalDecorator, runOnTransactionCommit: (callback: () => void) => callback() };
});

const OTHER_MODEL_ID = MODEL_ID + 1;
const PROJECTOR_ID = 77;
const PROJECTOR_FINGERPRINT = 'b'.repeat(64);

const withProjector = { threads: 8, mmproj: PROJECTOR_FINGERPRINT };

const ONE_GPU_PLACEMENT = 'placement:\n  gpus:\n    - { nodeId: 1, deviceKey: GPU-a }\n';

const documentEntries = (resolved: IEffectiveConfiguration): IEffectiveConfigurationEntry[] =>
  resolved.entries.filter(entry => entry.source !== ConfigurationSource.DECLARATION);

interface IWrittenRevisions {
  configurationRevision: string;
}

const definition = (overrides: Partial<IDeploymentDefinition> = {}): IDeploymentDefinition => ({
  name: 'llama-chat',
  modelId: MODEL_ID,
  presetId: PRESET_ID,
  backend: null,
  activationPolicy: ActivationPolicy.ALWAYS,
  description: '',
  document: 'threads: 8\n',
  ...overrides,
});

describe('DeploymentService', () => {
  /** `find` is typed, so a test can answer the served lookup and the fingerprint scan differently. */
  let deploymentRepository: {
    findOne: ReturnType<typeof vi.fn>;
    find: Mock<(options?: { where?: { modelId?: number; presetId?: number } }) => Promise<Deployment[]>>;
    insert: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
    delete: ReturnType<typeof vi.fn>;
    createQueryBuilder: ReturnType<typeof vi.fn>;
  };
  let eventService: { recordEvent: ReturnType<typeof vi.fn> };
  let modelService: {
    findWithThrow: ReturnType<typeof vi.fn>;
    findByFingerprints: ReturnType<typeof vi.fn>;
  };
  let presetService: { findWithThrow: ReturnType<typeof vi.fn> };
  let modelUsageRegistry: ModelUsageRegistry;
  let presetReferenceRegistry: PresetReferenceRegistry;
  let effectiveConfigurationService: EffectiveConfigurationService;
  let checkPlaced: MockInstance<ConfigurationService['checkPlaced']>;
  let deploymentService: DeploymentService;
  let nameTaken: boolean;
  let rawPresetCounts: { presetId: number; deployments: number }[];

  beforeEach(async () => {
    nameTaken = false;
    rawPresetCounts = [];

    deploymentRepository = {
      findOne: vi.fn().mockResolvedValue(null),
      find: vi.fn(() => Promise.resolve<Deployment[]>([])),
      insert: vi.fn().mockResolvedValue(undefined),
      update: vi.fn().mockResolvedValue(undefined),
      delete: vi.fn().mockResolvedValue(undefined),
      createQueryBuilder: vi.fn(() => ({
        select: vi.fn().mockReturnThis(),
        addSelect: vi.fn().mockReturnThis(),
        where: vi.fn().mockReturnThis(),
        groupBy: vi.fn().mockReturnThis(),
        getExists: vi.fn(() => Promise.resolve(nameTaken)),
        getRawMany: vi.fn(() => Promise.resolve(rawPresetCounts)),
      })),
    };

    eventService = { recordEvent: vi.fn().mockResolvedValue(undefined) };
    modelService = {
      findWithThrow: vi.fn(() => Promise.resolve(buildModel())),
      findByFingerprints: vi.fn(() => Promise.resolve(new Map())),
    };
    presetService = { findWithThrow: vi.fn(() => Promise.resolve(buildPreset())) };
    modelUsageRegistry = new ModelUsageRegistry();
    presetReferenceRegistry = new PresetReferenceRegistry();

    const moduleRef = await Test.createTestingModule({
      providers: [
        DeploymentService,
        ConfigurationRevisionService,
        ConfigurationService,
        ConfigurationValueService,
        EffectiveConfigurationService,
        { provide: EventService, useValue: eventService },
        ModelReferenceService,
        { provide: ModelService, useValue: modelService },
        { provide: ModelUsageRegistry, useValue: modelUsageRegistry },
        { provide: PresetService, useValue: presetService },
        { provide: PresetReferenceRegistry, useValue: presetReferenceRegistry },
        { provide: getRepositoryToken(Deployment), useValue: deploymentRepository },
      ],
    }).compile();

    effectiveConfigurationService = moduleRef.get(EffectiveConfigurationService);

    // Most fixtures name no placement; the rule has its own block below, which restores the real check.
    checkPlaced = vi.spyOn(moduleRef.get(ConfigurationService), 'checkPlaced').mockReturnValue(undefined);

    deploymentService = moduleRef.get(DeploymentService);
    deploymentService.onModuleInit();
  });

  describe('placement', () => {
    beforeEach(() => {
      checkPlaced.mockRestore();
    });

    it('refuses to create a deployment that does not place itself, under the placement field', async () => {
      await expect(deploymentService.create(definition(), TEST_USER_ACTOR)).rejects.toMatchObject({
        response: { message: [expect.objectContaining({ path: 'placement' })] },
      });
      expect(deploymentRepository.insert).not.toHaveBeenCalled();
    });

    it('creates a deployment that places itself, under a preset or standing alone', async () => {
      await deploymentService.create(definition({ document: 'placement:\n  nodeIds: [1]\n' }), TEST_USER_ACTOR);
      await deploymentService.create(
        definition({ presetId: null, backend: BackendId.LLAMA_CPP, document: 'placement:\n  nodeIds: [1]\n' }),
        TEST_USER_ACTOR
      );

      expect(deploymentRepository.insert).toHaveBeenCalledTimes(2);
    });

    it('refuses to save a deployment left with no placement, though it was placed before', async () => {
      deploymentRepository.findOne.mockResolvedValue(
        buildDeployment({ configuration: { placement: { nodeIds: [1] } } })
      );

      await expect(deploymentService.update(DEPLOYMENT_ID, definition(), TEST_USER_ACTOR)).rejects.toMatchObject({
        response: { message: [expect.objectContaining({ path: 'placement' })] },
      });
      expect(deploymentRepository.update).not.toHaveBeenCalled();
    });

    it("refuses to create a deployment whose GPUs its preset's device field names past, under that field", async () => {
      presetService.findWithThrow.mockResolvedValue(buildPreset({ configuration: { mmprojDevice: 1 } }));

      await expect(
        deploymentService.create(definition({ document: ONE_GPU_PLACEMENT }), TEST_USER_ACTOR)
      ).rejects.toMatchObject({ response: { message: [expect.objectContaining({ path: 'mmprojDevice' })] } });
      expect(deploymentRepository.insert).not.toHaveBeenCalled();
    });

    it("refuses to save a deployment whose GPUs its preset's device field names past, under that field", async () => {
      presetService.findWithThrow.mockResolvedValue(buildPreset({ configuration: { mmprojDevice: 1 } }));
      deploymentRepository.findOne.mockResolvedValue(
        buildDeployment({ configuration: { placement: { nodeIds: [1] } } })
      );

      await expect(
        deploymentService.update(DEPLOYMENT_ID, definition({ document: ONE_GPU_PLACEMENT }), TEST_USER_ACTOR)
      ).rejects.toMatchObject({ response: { message: [expect.objectContaining({ path: 'mmprojDevice' })] } });
      expect(deploymentRepository.update).not.toHaveBeenCalled();
    });

    it('reads a deployment as placed by its own document alone', () => {
      expect(deploymentService.isPlaced(buildDeployment({ preset: buildPreset(), configuration: {} }))).toBe(false);
      expect(
        deploymentService.isPlaced(
          buildDeployment({
            preset: buildPreset(),
            configuration: { placement: { gpus: [{ nodeId: 1, deviceKey: 'G' }] } },
          })
        )
      ).toBe(true);
    });
  });

  describe('create', () => {
    it('takes its backend from the preset it names and stores only its own keys', async () => {
      const deployment = await deploymentService.create(definition(), TEST_USER_ACTOR);

      expect(deployment.presetId).toBe(PRESET_ID);
      expect(deployment.backend).toBeNull();
      expect(deployment.document).toBe('threads: 8\n');
      expect(deployment.configuration).toEqual({ threads: 8 });
    });

    it.each([
      ['a user', TEST_USER_ACTOR],
      ['an API key', TEST_API_KEY_ACTOR],
    ])('records the creation against the actor, %s', async (_name, actor) => {
      await deploymentService.create(definition(), actor);

      expect(eventService.recordEvent).toHaveBeenCalledWith(
        EventType.DEPLOYMENT_CREATED,
        expect.anything(),
        expect.objectContaining({ ...actor, subjectType: EventPartyType.DEPLOYMENT })
      );
    });

    it('names the model it serves by its display name', async () => {
      modelService.findWithThrow.mockResolvedValue(buildModel({ displayName: 'Llama chat' }));

      await deploymentService.create(definition(), TEST_USER_ACTOR);

      const [, , options] = eventService.recordEvent.mock.calls[0] as [
        EventType,
        EventSeverity,
        { message: string; detail: { modelName: string } },
      ];

      expect(options.message).toBe('Created deployment **llama-chat** serving model **Llama chat**');
      expect(options.detail.modelName).toBe('Llama chat');
    });

    it('holds its configuration directly where it names no preset', async () => {
      const deployment = await deploymentService.create(
        definition({ presetId: null, backend: BackendId.LLAMA_CPP, document: 'image: llama:latest\n' }),
        TEST_USER_ACTOR
      );

      expect(deployment.presetId).toBeNull();
      expect(deployment.backend).toBe(BackendId.LLAMA_CPP);
    });

    it('refuses a deployment naming neither a preset nor a backend', async () => {
      await expect(deploymentService.create(definition({ presetId: null }), TEST_USER_ACTOR)).rejects.toThrow(
        'Choose a backend when the deployment does not use a preset'
      );
    });

    it('refuses a deployment naming a backend beside a preset', async () => {
      await expect(
        deploymentService.create(definition({ backend: BackendId.LLAMA_CPP }), TEST_USER_ACTOR)
      ).rejects.toThrow('A deployment that uses a preset must use the backend from that preset');
    });

    it('lets a deployment standing alone name no image, leaving the backend its tested one', async () => {
      const deployment = await deploymentService.create(
        definition({ presetId: null, backend: BackendId.LLAMA_CPP, document: 'threads: 8\n' }),
        TEST_USER_ACTOR
      );

      expect(deployment.configuration).toEqual({ threads: 8 });
    });

    it('refuses a name another deployment already holds, under the name field', async () => {
      nameTaken = true;

      await expect(deploymentService.create(definition(), TEST_USER_ACTOR)).rejects.toMatchObject({
        response: {
          message: [{ path: 'name', name: 'Name', message: 'A deployment with this name already exists' }],
        },
      });

      expect(deploymentRepository.insert).not.toHaveBeenCalled();
    });
  });

  describe('draft', () => {
    it('builds the deployment create would store, on the same revision, and writes nothing', async () => {
      const drafted = await deploymentService.draft(definition());

      expect(deploymentRepository.insert).not.toHaveBeenCalled();
      expect(eventService.recordEvent).not.toHaveBeenCalled();

      const created = await deploymentService.create(definition(), TEST_USER_ACTOR);

      expect(drafted.configuration).toEqual(created.configuration);
      expect(drafted.configurationRevision).toBe(created.configurationRevision);
    });

    it('carries its model and preset, which sizing and placing it read', async () => {
      const drafted = await deploymentService.draft(definition());

      expect(drafted.model).toEqual(buildModel());
      expect(drafted.preset).toEqual(buildPreset());
    });

    it('refuses a draft naming neither a preset nor a backend, as create does', async () => {
      await expect(deploymentService.draft(definition({ presetId: null }))).rejects.toThrow(
        'Choose a backend when the deployment does not use a preset'
      );
    });
  });

  describe('the companion a deployment names', () => {
    const document = `threads: 8\nmmproj: ${PROJECTOR_FINGERPRINT}\n`;

    it('refuses a fingerprint the catalogue does not hold', async () => {
      modelService.findByFingerprints.mockResolvedValue(new Map());

      await expect(deploymentService.create(definition({ document }), TEST_USER_ACTOR)).rejects.toThrow(
        'not in the catalogue'
      );
      expect(deploymentRepository.insert).not.toHaveBeenCalled();
    });

    it('refuses a fingerprint naming a file of the wrong type, saying what each is', async () => {
      const model = buildModel({ id: PROJECTOR_ID, fingerprint: PROJECTOR_FINGERPRINT, type: ModelType.LORA });

      modelService.findByFingerprints.mockResolvedValue(new Map([[PROJECTOR_FINGERPRINT, model]]));

      await expect(deploymentService.create(definition({ document }), TEST_USER_ACTOR)).rejects.toThrow(
        'Projector requires a multimodal projector'
      );
      expect(deploymentRepository.insert).not.toHaveBeenCalled();
    });

    it('names a file of the wrong type by its display name', async () => {
      const model = buildModel({
        id: PROJECTOR_ID,
        fingerprint: PROJECTOR_FINGERPRINT,
        type: ModelType.LORA,
        displayName: 'Gemma style',
      });

      modelService.findByFingerprints.mockResolvedValue(new Map([[PROJECTOR_FINGERPRINT, model]]));

      await expect(deploymentService.create(definition({ document }), TEST_USER_ACTOR)).rejects.toThrow(
        'Gemma style is a LoRA adapter'
      );
    });

    it('refuses an update that moves onto a fingerprint the catalogue does not hold', async () => {
      deploymentRepository.findOne.mockResolvedValue(buildDeployment());
      modelService.findByFingerprints.mockResolvedValue(new Map());

      await expect(deploymentService.update(DEPLOYMENT_ID, definition({ document }), TEST_USER_ACTOR)).rejects.toThrow(
        'not in the catalogue'
      );
      expect(deploymentRepository.update).not.toHaveBeenCalled();
    });

    it('lets an edit through where the projector it already named was re-typed by a later scan', async () => {
      const retyped = buildModel({ id: PROJECTOR_ID, fingerprint: PROJECTOR_FINGERPRINT, type: ModelType.LORA });

      deploymentRepository.findOne.mockResolvedValue(buildDeployment({ configuration: withProjector }));
      modelService.findByFingerprints.mockResolvedValue(new Map([[PROJECTOR_FINGERPRINT, retyped]]));

      await deploymentService.update(DEPLOYMENT_ID, definition({ document }), TEST_USER_ACTOR);

      expect(deploymentRepository.update).toHaveBeenCalled();
    });

    it('lets a deployment inherit a companion its preset already named, since its own form cannot fix it', async () => {
      presetService.findWithThrow.mockResolvedValue(buildPreset({ configuration: withProjector }));
      modelService.findByFingerprints.mockResolvedValue(new Map());

      await deploymentService.create(definition(), TEST_USER_ACTOR);

      expect(deploymentRepository.insert).toHaveBeenCalled();
    });
  });

  describe('the files a deployment may serve', () => {
    const cases: [ModelType, string][] = [
      [ModelType.PROJECTOR, 'multimodal projector'],
      [ModelType.LORA, 'LoRA adapter'],
      [ModelType.CONTROL_VECTOR, 'control vector'],
    ];

    it.each(cases)('refuses a deployment created against a %s, naming what the file is', async (type, named) => {
      modelService.findWithThrow.mockResolvedValue(buildModel({ type }));

      await expect(deploymentService.create(definition(), TEST_USER_ACTOR)).rejects.toThrow(named);
      expect(deploymentRepository.insert).not.toHaveBeenCalled();
    });

    it.each(cases)('refuses a deployment moved onto a %s, naming what the file is', async (type, named) => {
      deploymentRepository.findOne.mockResolvedValue(buildDeployment());
      modelService.findWithThrow.mockResolvedValue(buildModel({ id: OTHER_MODEL_ID, type }));

      await expect(
        deploymentService.update(DEPLOYMENT_ID, definition({ modelId: OTHER_MODEL_ID }), TEST_USER_ACTOR)
      ).rejects.toThrow(named);
      expect(deploymentRepository.update).not.toHaveBeenCalled();
    });

    it('refuses a deployment created against a model in a format its backend does not load, naming both', async () => {
      modelService.findWithThrow.mockResolvedValue(buildModel({ name: 'whisper', format: ModelFormat.SAFETENSORS }));

      await expect(deploymentService.create(definition(), TEST_USER_ACTOR)).rejects.toThrow(
        'whisper uses safetensors format. llama.cpp only supports GGUF'
      );
      expect(deploymentRepository.insert).not.toHaveBeenCalled();
    });

    it('refuses a deployment moved onto a model in a format its backend does not load', async () => {
      deploymentRepository.findOne.mockResolvedValue(buildDeployment());
      modelService.findWithThrow.mockResolvedValue(buildModel({ id: OTHER_MODEL_ID, format: ModelFormat.SAFETENSORS }));

      await expect(
        deploymentService.update(DEPLOYMENT_ID, definition({ modelId: OTHER_MODEL_ID }), TEST_USER_ACTOR)
      ).rejects.toThrow('safetensors');
      expect(deploymentRepository.update).not.toHaveBeenCalled();
    });

    it('refuses a deployment of a model whose architecture its backend lists no single-card pipeline for, naming it', async () => {
      presetService.findWithThrow.mockResolvedValue(buildPreset({ backend: BackendId.VLLM_OMNI, configuration: {} }));
      modelService.findWithThrow.mockResolvedValue(
        buildModel({
          name: 'Qwen2.5-Omni-7B',
          format: ModelFormat.SAFETENSORS,
          safetensorsMetadata: { dtype: 'BF16', tensorCount: 1, parameterCount: 1, architecture: 'qwen2_5_omni' },
        })
      );

      await expect(deploymentService.create(definition({ document: '' }), TEST_USER_ACTOR)).rejects.toThrow(
        'Qwen2.5-Omni-7B has the qwen2_5_omni architecture, which vllm-omni lists no single-card pipeline for'
      );
      expect(deploymentRepository.insert).not.toHaveBeenCalled();
    });

    it('takes a deployment of a model whose architecture its backend lists stages for', async () => {
      presetService.findWithThrow.mockResolvedValue(buildPreset({ backend: BackendId.VLLM_OMNI, configuration: {} }));
      modelService.findWithThrow.mockResolvedValue(
        buildModel({
          format: ModelFormat.SAFETENSORS,
          safetensorsMetadata: { dtype: 'BF16', tensorCount: 1, parameterCount: 1, architecture: 'qwen3_tts' },
        })
      );

      await deploymentService.create(definition({ document: '' }), TEST_USER_ACTOR);

      expect(deploymentRepository.insert).toHaveBeenCalled();
    });

    it('refuses a deployment moved onto a backend that lists no stages for its model', async () => {
      const model = buildModel({ format: ModelFormat.SAFETENSORS });

      deploymentRepository.findOne.mockResolvedValue(buildDeployment({ model }));
      modelService.findWithThrow.mockResolvedValue(model);

      await expect(
        deploymentService.update(
          DEPLOYMENT_ID,
          definition({ presetId: null, backend: BackendId.VLLM_OMNI, document: '' }),
          TEST_USER_ACTOR
        )
      ).rejects.toThrow('has no architecture');
      expect(deploymentRepository.update).not.toHaveBeenCalled();
    });

    it('refuses a deployment of a model whose tasks its backend serves none of, naming them', async () => {
      presetService.findWithThrow.mockResolvedValue(buildPreset({ backend: BackendId.VLLM, configuration: {} }));
      modelService.findWithThrow.mockResolvedValue(
        buildModel({ name: 'Qwen3-TTS', format: ModelFormat.SAFETENSORS, detectedTasks: [ModelTask.SPEECH] })
      );

      await expect(deploymentService.create(definition({ document: '' }), TEST_USER_ACTOR)).rejects.toThrow(
        'Qwen3-TTS has the speech task, which this vllm deployment cannot serve'
      );
      expect(deploymentRepository.insert).not.toHaveBeenCalled();
    });

    it('refuses a deployment moved onto a backend that cannot serve all its tasks from one launch', async () => {
      const model = buildModel({
        format: ModelFormat.SAFETENSORS,
        assignedTasks: [ModelTask.CHAT, ModelTask.EMBEDDING],
      });

      deploymentRepository.findOne.mockResolvedValue(buildDeployment({ model }));
      modelService.findWithThrow.mockResolvedValue(model);

      await expect(
        deploymentService.update(
          DEPLOYMENT_ID,
          definition({ presetId: null, backend: BackendId.VLLM, document: '' }),
          TEST_USER_ACTOR
        )
      ).rejects.toThrow('has the chat and embedding tasks. One vllm deployment serves only one of them');
      expect(deploymentRepository.update).not.toHaveBeenCalled();
    });

    describe('a speech model on llama.cpp, which speaks only through a projector', () => {
      const speech = buildModel({ name: 'OuteTTS-1.0', detectedTasks: [ModelTask.SPEECH] });
      const projector = buildModel({
        id: PROJECTOR_ID,
        fingerprint: PROJECTOR_FINGERPRINT,
        type: ModelType.PROJECTOR,
        modalities: [ProjectorModality.SPEECH],
      });

      beforeEach(() => {
        modelService.findWithThrow.mockResolvedValue(speech);
        modelService.findByFingerprints.mockResolvedValue(new Map([[PROJECTOR_FINGERPRINT, projector]]));
      });

      it('is taken beside a projector that speaks, and refused without one', async () => {
        await deploymentService.create(
          definition({ document: `threads: 8\nmmproj: ${PROJECTOR_FINGERPRINT}\n` }),
          TEST_USER_ACTOR
        );
        expect(deploymentRepository.insert).toHaveBeenCalledOnce();

        await expect(
          deploymentService.create(definition({ document: 'threads: 8\n' }), TEST_USER_ACTOR)
        ).rejects.toThrow('OuteTTS-1.0 has the speech task, which this llama.cpp deployment cannot serve');
      });

      it('refuses an edit that drops the projector, though the model and backend stay', async () => {
        deploymentRepository.findOne.mockResolvedValue(
          buildDeployment({ model: speech, configuration: withProjector })
        );

        await expect(
          deploymentService.update(DEPLOYMENT_ID, definition({ document: 'threads: 8\n' }), TEST_USER_ACTOR)
        ).rejects.toThrow('which this llama.cpp deployment cannot serve');
        expect(deploymentRepository.update).not.toHaveBeenCalled();
      });
    });

    it('takes a deployment of a chat model on vLLM', async () => {
      presetService.findWithThrow.mockResolvedValue(buildPreset({ backend: BackendId.VLLM, configuration: {} }));
      modelService.findWithThrow.mockResolvedValue(
        buildModel({ format: ModelFormat.SAFETENSORS, detectedTasks: [ModelTask.CHAT] })
      );

      await deploymentService.create(definition({ document: '' }), TEST_USER_ACTOR);

      expect(deploymentRepository.insert).toHaveBeenCalled();
    });

    it.each([
      ['a format its backend does not load', buildModel({ format: ModelFormat.SAFETENSORS })],
      ['a file a later scan re-typed', buildModel({ type: ModelType.PROJECTOR })],
    ])('refuses an edit to a deployment of %s, though it keeps its model and backend', async (_, model) => {
      deploymentRepository.findOne.mockResolvedValue(buildDeployment({ model }));
      modelService.findWithThrow.mockResolvedValue(model);

      await expect(
        deploymentService.update(DEPLOYMENT_ID, definition({ name: 'renamed' }), TEST_USER_ACTOR)
      ).rejects.toThrow(BadRequestException);
      expect(deploymentRepository.update).not.toHaveBeenCalled();
    });

    it('refuses a deployment moved onto a backend that does not load its model, keeping the model', async () => {
      const model = buildModel({ name: 'llama-3-8b', format: ModelFormat.GGUF });

      deploymentRepository.findOne.mockResolvedValue(buildDeployment({ model }));
      modelService.findWithThrow.mockResolvedValue(model);

      await expect(
        deploymentService.update(
          DEPLOYMENT_ID,
          definition({ presetId: null, backend: BackendId.VLLM, document: '' }),
          TEST_USER_ACTOR
        )
      ).rejects.toThrow('llama-3-8b uses GGUF format. vllm only supports safetensors');
      expect(deploymentRepository.update).not.toHaveBeenCalled();
    });

    it('lets a deployment moved onto a backend that loads its model be edited', async () => {
      const model = buildModel({ format: ModelFormat.SAFETENSORS });

      deploymentRepository.findOne.mockResolvedValue(buildDeployment({ model }));
      modelService.findWithThrow.mockResolvedValue(model);

      await deploymentService.update(
        DEPLOYMENT_ID,
        definition({ presetId: null, backend: BackendId.VLLM, document: '' }),
        TEST_USER_ACTOR
      );

      expect(deploymentRepository.update).toHaveBeenCalled();
    });
  });

  describe('resolveConfiguration', () => {
    it('overlays the deployment on its preset, attributing each value to the layer it came from', () => {
      const resolved = deploymentService.resolveConfiguration(buildDeployment());

      expect(resolved.backend).toBe(BackendId.LLAMA_CPP);
      expect(resolved.configuration).toEqual({ image: 'llama:latest', threads: 8 });
      expect(documentEntries(resolved)).toEqual([
        { key: 'image', value: 'llama:latest', source: ConfigurationSource.PRESET, modelled: true },
        { key: 'threads', value: 8, source: ConfigurationSource.DEPLOYMENT, presetValue: 16, modelled: true },
      ]);
    });

    it("reports the backend's declared defaults beside the keys the documents set", () => {
      const resolved = deploymentService.resolveConfiguration(buildDeployment());
      const declared = resolved.entries.filter(entry => entry.source === ConfigurationSource.DECLARATION);

      expect(declared.map(entry => entry.key)).toEqual([
        'startTimeoutSeconds',
        'contextSize',
        'parallel',
        'ubatchSize',
        'cacheTypeK',
        'cacheTypeV',
        'jinja',
      ]);
    });

    it('attributes every value to a deployment naming no preset', () => {
      const deployment = buildDeployment({
        presetId: null,
        preset: undefined,
        backend: BackendId.LLAMA_CPP,
        configuration: { image: 'llama:latest', threads: 8 },
      });

      expect(documentEntries(deploymentService.resolveConfiguration(deployment)).map(entry => entry.source)).toEqual([
        ConfigurationSource.DEPLOYMENT,
        ConfigurationSource.DEPLOYMENT,
      ]);
    });
  });

  describe('previewPresetSwap', () => {
    beforeEach(() => {
      deploymentRepository.findOne.mockResolvedValue(buildDeployment());
    });

    it('names the preset the deployment would move to and what the swap would drop', async () => {
      vi.spyOn(effectiveConfigurationService, 'orphanedKeys').mockReturnValue(['threads']);

      await expect(
        deploymentService.previewPresetSwap(DEPLOYMENT_ID, {
          presetId: PRESET_ID,
          backend: null,
          document: 'threads: 8\n',
        })
      ).resolves.toEqual({ backend: BackendId.LLAMA_CPP, presetName: 'Single 4090', droppedKeys: ['threads'] });
    });

    it('drops nothing where the backend is unchanged', async () => {
      await expect(
        deploymentService.previewPresetSwap(DEPLOYMENT_ID, {
          presetId: PRESET_ID,
          backend: null,
          document: 'threads: 8\n',
        })
      ).resolves.toMatchObject({ droppedKeys: [] });
    });

    it('names no preset where the swap moves the deployment onto its own configuration', async () => {
      await expect(
        deploymentService.previewPresetSwap(DEPLOYMENT_ID, {
          presetId: null,
          backend: BackendId.LLAMA_CPP,
          document: 'image: llama:latest\n',
        })
      ).resolves.toMatchObject({ presetName: null });
    });
  });

  describe('update', () => {
    beforeEach(() => {
      deploymentRepository.findOne.mockResolvedValue(buildDeployment());
    });

    it('removes the overrides the new backend has no field for, comments around them intact', async () => {
      vi.spyOn(effectiveConfigurationService, 'orphanedKeys').mockReturnValue(['gpuLayers']);

      await deploymentService.update(
        DEPLOYMENT_ID,
        definition({ document: '# tuning\nthreads: 8\ngpuLayers: 99\n' }),
        TEST_USER_ACTOR
      );

      expect(deploymentRepository.update).toHaveBeenCalledWith(
        { id: DEPLOYMENT_ID },
        expect.objectContaining({ document: '# tuning\nthreads: 8\n', configuration: { threads: 8 } })
      );
    });

    it('carries every override across where the backend is unchanged', async () => {
      await deploymentService.update(
        DEPLOYMENT_ID,
        definition({ document: 'threads: 8\ngpuLayers: 99\n' }),
        TEST_USER_ACTOR
      );

      expect(deploymentRepository.update).toHaveBeenCalledWith(
        { id: DEPLOYMENT_ID },
        expect.objectContaining({ configuration: { threads: 8, gpuLayers: 99 } })
      );
    });

    it('announces the change once it is written, so the deployment supervisor reconciles it', async () => {
      const changed = vi.fn();

      deploymentService.deploymentChanged().subscribe(changed);

      await deploymentService.update(DEPLOYMENT_ID, definition({ document: 'threads: 8\n' }), TEST_USER_ACTOR);

      expect(changed).toHaveBeenCalledWith(DEPLOYMENT_ID);
    });

    it('clears the run of failed starts, so an edit is tried without waiting out the backoff', async () => {
      await deploymentService.update(DEPLOYMENT_ID, definition({ document: 'threads: 8\n' }), TEST_USER_ACTOR);

      expect(deploymentRepository.update).toHaveBeenCalledWith(expect.objectContaining({ id: DEPLOYMENT_ID }), {
        launchFailures: 0,
        lastLaunchFailureDate: null,
        lastLaunchFailure: null,
      });
    });
  });

  describe('setEnabled', () => {
    it('announces the change once it is written, so the deployment supervisor reconciles it', async () => {
      const changed = vi.fn();

      deploymentRepository.findOne.mockResolvedValue(buildDeployment());
      deploymentService.deploymentChanged().subscribe(changed);

      await deploymentService.setEnabled(DEPLOYMENT_ID, false, TEST_USER_ACTOR);

      expect(changed).toHaveBeenCalledWith(DEPLOYMENT_ID);
    });
  });

  describe('remove', () => {
    it("records the model it served by the model's display name", async () => {
      deploymentRepository.findOne.mockResolvedValue(
        buildDeployment({ model: buildModel({ displayName: 'Llama chat' }) })
      );

      await deploymentService.remove(DEPLOYMENT_ID, TEST_USER_ACTOR);

      const [type, , options] = eventService.recordEvent.mock.calls[0] as [
        EventType,
        EventSeverity,
        { detail: { modelName: string } },
      ];

      expect(type).toBe(EventType.DEPLOYMENT_DELETED);
      expect(options.detail.modelName).toBe('Llama chat');
    });
  });

  describe('countByPreset', () => {
    it('counts the deployments naming each preset', async () => {
      rawPresetCounts = [
        { presetId: PRESET_ID, deployments: 3 },
        { presetId: PRESET_ID + 1, deployments: 1 },
      ];

      await expect(deploymentService.countByPreset([PRESET_ID, PRESET_ID + 1])).resolves.toEqual(
        new Map([
          [PRESET_ID, 3],
          [PRESET_ID + 1, 1],
        ])
      );
    });

    it('leaves a preset no deployment names out of the map', async () => {
      await expect(deploymentService.countByPreset([PRESET_ID])).resolves.toEqual(new Map());
    });

    it('asks nothing of the database for an empty list', async () => {
      await expect(deploymentService.countByPreset([])).resolves.toEqual(new Map());

      expect(deploymentRepository.createQueryBuilder).not.toHaveBeenCalled();
    });
  });

  describe('findPresetImpact', () => {
    it('counts the deployments taking each changed key from the preset', async () => {
      deploymentRepository.find.mockResolvedValue([
        buildDeployment({ configuration: {} }),
        buildDeployment({ configuration: { threads: 4 } }),
      ]);

      await expect(deploymentService.findPresetImpact(PRESET_ID, 'image: llama:latest\nthreads: 8\n')).resolves.toEqual(
        {
          deployments: 2,
          affectedDeployments: 1,
          changedFields: [{ key: 'threads', inheritingDeployments: 1 }],
        }
      );
    });

    it('reports no changed field where the document matches the one the preset holds', async () => {
      deploymentRepository.find.mockResolvedValue([buildDeployment()]);

      await expect(
        deploymentService.findPresetImpact(PRESET_ID, 'image: llama:latest\nthreads: 16\n')
      ).resolves.toEqual({ deployments: 1, affectedDeployments: 0, changedFields: [] });
    });

    it('refuses a document the backend will not accept, so the count is never read off an invalid save', async () => {
      await expect(
        issuePathsFrom(() => deploymentService.findPresetImpact(PRESET_ID, 'threads: many\n'))
      ).resolves.toEqual(expect.arrayContaining(['threads']));
    });
  });

  describe('revisions', () => {
    const revisionPassedTo = (call: 'insert' | 'update'): IWrittenRevisions =>
      (call === 'insert'
        ? deploymentRepository.insert.mock.calls[0][0]
        : deploymentRepository.update.mock.calls[0][1]) as IWrittenRevisions;

    it('starts a new deployment on the revision it was created at', async () => {
      const deployment = await deploymentService.create(definition(), TEST_USER_ACTOR);

      expect(deployment.configurationRevision).toHaveLength(64);
    });

    it('moves the revision when an edit changes a relaunch-required field', async () => {
      deploymentRepository.findOne.mockResolvedValue(buildDeployment());
      const before = (await deploymentService.create(definition(), TEST_USER_ACTOR)).configurationRevision;
      deploymentRepository.update.mockClear();

      await deploymentService.update(DEPLOYMENT_ID, definition({ document: 'threads: 4\n' }), TEST_USER_ACTOR);

      expect(revisionPassedTo('update').configurationRevision).not.toBe(before);
    });

    it('leaves the revision where it stands when an edit changes a hot field alone', async () => {
      deploymentRepository.findOne.mockResolvedValue(buildDeployment());
      const before = (await deploymentService.create(definition(), TEST_USER_ACTOR)).configurationRevision;
      deploymentRepository.update.mockClear();

      await deploymentService.update(
        DEPLOYMENT_ID,
        definition({ document: 'threads: 8\nreplicas: 4\n' }),
        TEST_USER_ACTOR
      );

      expect(revisionPassedTo('update').configurationRevision).toBe(before);
    });

    it('leaves the revision where it stands when only the name and the activation policy change', async () => {
      deploymentRepository.findOne.mockResolvedValue(buildDeployment());
      const before = (await deploymentService.create(definition(), TEST_USER_ACTOR)).configurationRevision;
      deploymentRepository.update.mockClear();

      await deploymentService.update(
        DEPLOYMENT_ID,
        definition({ name: 'llama-chat-v2', activationPolicy: ActivationPolicy.ON_DEMAND }),
        TEST_USER_ACTOR
      );

      expect(revisionPassedTo('update').configurationRevision).toBe(before);
    });
  });

  describe('onPresetConfigurationChanged', () => {
    const INHERITING_ID = 1;
    const OVERRIDING_ID = 2;

    /** Writes each settled revision back onto its deployment and clears the recorded update calls. */
    const settle = async (): Promise<Deployment[]> => {
      const deployments = [
        buildDeployment({ id: INHERITING_ID, configuration: {} }),
        buildDeployment({ id: OVERRIDING_ID, configuration: { flashAttn: 'on' } }),
      ];
      deploymentRepository.find.mockResolvedValue(deployments);

      await deploymentService.onPresetConfigurationChanged(PRESET_ID);

      const updates = deploymentRepository.update.mock.calls as [{ id: number }, IWrittenRevisions][];

      for (const [{ id }, { configurationRevision }] of updates) {
        const settled = deployments.find(deployment => deployment.id === id);
        if (settled) {
          settled.configurationRevision = configurationRevision;
        }
      }

      deploymentRepository.update.mockClear();

      return deployments;
    };

    const changePresetTo = (deployments: Deployment[], configuration: ConfigurationDocument): void => {
      for (const deployment of deployments) {
        deployment.preset = buildPreset({ configuration });
      }
    };

    it('moves the revision of a deployment inheriting the changed field', async () => {
      const deployments = await settle();
      changePresetTo(deployments, { image: 'llama:latest', threads: 16, flashAttn: 'off' });

      await deploymentService.onPresetConfigurationChanged(PRESET_ID);

      const [[{ id }, written]] = deploymentRepository.update.mock.calls as [{ id: number }, IWrittenRevisions][];

      expect(id).toBe(INHERITING_ID);
      expect(written.configurationRevision).toHaveLength(64);
    });

    it('emits changes only for updated revisions after the transaction commits', async () => {
      const deployments = await settle();
      const announced: number[] = [];

      deploymentService.deploymentChanged().subscribe(id => announced.push(id));
      changePresetTo(deployments, { image: 'llama:latest', threads: 16, flashAttn: 'off' });

      await deploymentService.onPresetConfigurationChanged(PRESET_ID);

      expect(announced).toEqual([INHERITING_ID]);
    });

    it('keeps the revision unchanged when the deployment overrides the edited field', async () => {
      const deployments = await settle();
      changePresetTo(deployments, { image: 'llama:latest', threads: 16, flashAttn: 'off' });

      await deploymentService.onPresetConfigurationChanged(PRESET_ID);

      expect(deploymentRepository.update).not.toHaveBeenCalledWith({ id: OVERRIDING_ID }, expect.anything());
    });

    it('keeps deployment revisions unchanged after hot-field preset edits', async () => {
      const deployments = await settle();
      changePresetTo(deployments, { image: 'llama:latest', threads: 16, replicas: 4 });

      await deploymentService.onPresetConfigurationChanged(PRESET_ID);

      expect(deploymentRepository.update).not.toHaveBeenCalled();
    });
  });

  describe('onModelTasksChanged', () => {
    it("moves the revision of a vLLM deployment whose model's tasks now pick another engine, and announces it", async () => {
      const model = buildModel({ format: ModelFormat.SAFETENSORS, detectedTasks: [ModelTask.CHAT] });
      const deployment = buildDeployment({
        model,
        presetId: null,
        preset: undefined,
        backend: BackendId.VLLM,
        configuration: {},
      });
      const announced: number[] = [];

      deploymentRepository.find.mockResolvedValue([deployment]);
      deploymentService.deploymentChanged().subscribe(id => announced.push(id));

      await deploymentService.onModelTasksChanged(model.id);

      const [[{ id }, written]] = deploymentRepository.update.mock.calls as [{ id: number }, IWrittenRevisions][];
      deployment.configurationRevision = written.configurationRevision;
      deploymentRepository.update.mockClear();

      model.assignedTasks = [ModelTask.EMBEDDING];
      await deploymentService.onModelTasksChanged(model.id);

      expect(id).toBe(deployment.id);
      expect(deploymentRepository.update).toHaveBeenCalledWith({ id: deployment.id }, expect.anything());
      expect(announced).toEqual([deployment.id, deployment.id]);
    });

    it('keeps the revision of a deployment whose backend picks no arguments by task', async () => {
      const model = buildModel({ detectedTasks: [ModelTask.CHAT] });
      const deployment = buildDeployment({ model });

      deploymentRepository.find.mockResolvedValue([deployment]);
      await deploymentService.onModelTasksChanged(model.id);
      const [[, written]] = deploymentRepository.update.mock.calls as [{ id: number }, IWrittenRevisions][];
      deployment.configurationRevision = written.configurationRevision;
      deploymentRepository.update.mockClear();

      model.assignedTasks = [ModelTask.EMBEDDING];
      await deploymentService.onModelTasksChanged(model.id);

      expect(deploymentRepository.update).not.toHaveBeenCalled();
    });
  });

  describe('references', () => {
    /** The served lookup finds nothing, so only the fingerprint scan can name the deployment. */
    const holdsProjector = (deployment: Deployment) => {
      modelService.findWithThrow.mockResolvedValue(
        buildModel({ id: PROJECTOR_ID, fingerprint: PROJECTOR_FINGERPRINT, type: ModelType.PROJECTOR })
      );
      deploymentRepository.find.mockImplementation(options =>
        Promise.resolve(options?.where === undefined ? [deployment] : [])
      );
    };

    it('names the deployments that hold a model, so deleting it is refused', async () => {
      deploymentRepository.find.mockResolvedValue([buildDeployment()]);

      await expect(modelUsageRegistry.findUsage(MODEL_ID)).resolves.toEqual([
        { kind: 'deployment', name: 'llama-chat' },
      ]);
    });

    it('names a deployment holding the model only as a companion, so deleting the projector is refused', async () => {
      holdsProjector(buildDeployment({ configuration: withProjector }));

      await expect(modelUsageRegistry.findUsage(PROJECTOR_ID)).resolves.toEqual([
        { kind: 'deployment', name: 'llama-chat' },
      ]);
    });

    it('names no deployment for a projector none of them holds', async () => {
      holdsProjector(buildDeployment({ configuration: { threads: 8 } }));

      await expect(modelUsageRegistry.findUsage(PROJECTOR_ID)).resolves.toEqual([]);
    });

    it('names a deployment once where it both serves a model and references it as a companion', async () => {
      deploymentRepository.find.mockImplementation(() =>
        Promise.resolve([buildDeployment({ configuration: withProjector })])
      );
      modelService.findWithThrow.mockResolvedValue(
        buildModel({ fingerprint: PROJECTOR_FINGERPRINT, type: ModelType.PROJECTOR })
      );

      await expect(modelUsageRegistry.findUsage(MODEL_ID)).resolves.toEqual([
        { kind: 'deployment', name: 'llama-chat' },
      ]);
    });

    it('names the deployments that hold a preset, so deleting it is refused', async () => {
      deploymentRepository.find.mockResolvedValue([buildDeployment()]);

      await expect(presetReferenceRegistry.findReferences(PRESET_ID)).resolves.toEqual([
        { kind: 'deployment', name: 'llama-chat' },
      ]);
    });
  });

  describe('getBackend', () => {
    it('reads the backend from the preset where the deployment names one', () => {
      const deployment = new Deployment({
        name: 'llama-chat',
        modelId: MODEL_ID,
        presetId: PRESET_ID,
        backend: null,
        activationPolicy: ActivationPolicy.ALWAYS,
        description: null,
        schemaVersion: 1,
        document: '',
        configuration: {},
        configurationRevision: '',
      });
      deployment.preset = buildPreset();

      expect(deploymentService.getBackend(deployment)).toBe(BackendId.LLAMA_CPP);
    });
  });
});
