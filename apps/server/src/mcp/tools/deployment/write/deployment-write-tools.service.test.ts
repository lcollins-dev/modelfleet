import { Logger } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { BackendId, ENVIRONMENT_FIELD } from '@libs/backends';
import { ActivationPolicy, EventPartyType } from '@libs/dto';

import { Deployment } from '@/core/deployment/entities/deployment.entity';

import { WriteThrottleService } from '../../../throttle/write-throttle.service';
import { DeploymentReadService } from '../deployment-read.service';
import { DeploymentWriteToolsService } from './deployment-write-tools.service';
import { DeploymentWriteService } from './deployment-write.service';
import { PresetService } from '@/core/preset/preset.service';
import { DeploymentSupervisorService } from '@/core/supervisor/deployment-supervisor.service';

import { REDACTED } from '../../../redaction/configuration-redactor';
import { buildApiKey, TEST_API_KEY_ID } from '@/test/api-key.factory';
import { buildDeployment, TEST_DEPLOYMENT_ID } from '@/test/deployment.factory';
import { buildInstance } from '@/test/instance.factory';
import { ANSWER_MAX_LENGTH, McpTestClient } from '@/test/mcp-client';
import { McpReadMocks } from '@/test/mcp-read-mocks';
import { TEST_MODEL_ID } from '@/test/model.factory';
import { TEST_NODE_ID } from '@/test/node.factory';
import { buildPreset, TEST_PRESET_ID } from '@/test/preset.factory';

const KEY_ACTOR = { actorType: EventPartyType.API_KEY, actorId: `${TEST_API_KEY_ID}` };
const STORED_SECRET = 'hf_stored_secret_value';
const STORED_DOCUMENT = `# Tuned for a single 4090\nthreads: 8\n${ENVIRONMENT_FIELD}:\n  HF_TOKEN: ${STORED_SECRET}\n`;

describe('DeploymentWriteToolsService', () => {
  let deployment: Deployment;
  let mocks: McpReadMocks;
  let core: {
    create: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
    setEnabled: ReturnType<typeof vi.fn>;
    previewPresetSwap: ReturnType<typeof vi.fn>;
  };
  let supervisor: {
    factsFor: ReturnType<typeof vi.fn>;
    startByHand: ReturnType<typeof vi.fn>;
    stopByHand: ReturnType<typeof vi.fn>;
  };
  let requestRestart: ReturnType<typeof vi.fn>;
  let findPreset: ReturnType<typeof vi.fn>;
  let mcp: McpTestClient;

  beforeEach(async () => {
    vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);

    deployment = buildDeployment({
      document: STORED_DOCUMENT,
      configuration: { threads: 8, [ENVIRONMENT_FIELD]: { HF_TOKEN: STORED_SECRET } },
    });
    mocks = new McpReadMocks();
    core = {
      create: vi.fn().mockResolvedValue(deployment),
      update: vi.fn().mockResolvedValue(undefined),
      setEnabled: vi.fn().mockResolvedValue(undefined),
      previewPresetSwap: vi.fn().mockResolvedValue({ backend: BackendId.LLAMA_CPP, presetName: null, droppedKeys: [] }),
    };
    supervisor = {
      factsFor: vi.fn().mockReturnValue({ enabled: true, givenUp: false, inFlight: 0 }),
      startByHand: vi.fn().mockResolvedValue({ started: [], refused: [], evicting: [] }),
      stopByHand: vi.fn().mockResolvedValue(undefined),
    };
    requestRestart = vi.fn().mockResolvedValue(true);
    findPreset = vi.fn().mockResolvedValue(buildPreset());

    Object.assign(mocks.deploymentService, core);
    Object.assign(mocks.instanceService, { requestRestart });
    Object.assign(mocks.nodeService, {
      findNames: vi.fn((ids: number[]) => Promise.resolve(new Map(ids.map(id => [id, `rig-${id}`])))),
    });
    mocks.deploymentService.findWithThrow.mockImplementation(() => Promise.resolve(deployment));

    const moduleRef = await mocks.compile([
      DeploymentReadService,
      DeploymentWriteService,
      DeploymentWriteToolsService,
      { provide: DeploymentSupervisorService, useValue: supervisor },
      { provide: PresetService, useValue: { findWithThrow: findPreset } },
      { provide: WriteThrottleService, useValue: { count: vi.fn().mockResolvedValue(undefined) } },
    ]);

    mcp = await new McpTestClient().connectProviders([moduleRef.get(DeploymentWriteToolsService)], buildApiKey());
  });

  it('marks each tool as a change, destructive and idempotent as it is', async () => {
    const { tools } = await mcp.client.listTools();
    const hints = tools.map(tool => [tool.name, tool.annotations?.destructiveHint, tool.annotations?.idempotentHint]);

    expect(tools.every(tool => tool.annotations?.readOnlyHint === false)).toBe(true);
    expect(hints).toEqual([
      ['create_deployment', false, false],
      ['update_deployment', true, true],
      ['set_deployment_enabled', true, true],
      ['start_deployment', false, true],
      ['stop_deployment', true, true],
      ['restart_deployment', true, true],
    ]);
  });

  it('creates a deployment from settings written as YAML, as the key, and answers it as get_deployment does', async () => {
    const answer = await mcp.call('create_deployment', {
      name: 'llama-chat',
      modelId: TEST_MODEL_ID,
      presetId: TEST_PRESET_ID,
      activationPolicy: ActivationPolicy.ON_DEMAND,
      settings: { placement: { nodeIds: [TEST_NODE_ID] } },
    });

    expect(core.create).toHaveBeenCalledWith(
      {
        name: 'llama-chat',
        modelId: TEST_MODEL_ID,
        presetId: TEST_PRESET_ID,
        backend: null,
        activationPolicy: ActivationPolicy.ON_DEMAND,
        description: '',
        document: `placement:\n  nodeIds:\n    - ${TEST_NODE_ID}\n`,
      },
      KEY_ACTOR
    );
    expect(answer.result).toMatchObject({ deployment: { id: TEST_DEPLOYMENT_ID, name: 'llama-chat' } });
  });

  it('keeps a redacted variable only where the preset it names holds one', async () => {
    const create = (name: string) =>
      mcp.call('create_deployment', {
        name,
        modelId: TEST_MODEL_ID,
        presetId: TEST_PRESET_ID,
        activationPolicy: ActivationPolicy.ON_DEMAND,
        settings: { [ENVIRONMENT_FIELD]: { HF_TOKEN: REDACTED, LOG: 'debug' } },
      });

    const refused = await create('no-token');

    findPreset.mockResolvedValue(buildPreset({ configuration: { [ENVIRONMENT_FIELD]: { HF_TOKEN: STORED_SECRET } } }));

    const kept = await create('inherits-token');

    expect(refused.error).toContain(`settings.${ENVIRONMENT_FIELD}.HF_TOKEN: No stored value to keep.`);
    expect(kept.error).toBeUndefined();
    expect(core.create).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ name: 'inherits-token', document: `${ENVIRONMENT_FIELD}:\n  LOG: debug\n` }),
      KEY_ACTOR
    );
  });

  it('changes only what it is given, keeping the comments, other keys and redacted secrets of the stored YAML', async () => {
    await mcp.call('update_deployment', {
      deploymentId: TEST_DEPLOYMENT_ID,
      settings: { threads: 16, [ENVIRONMENT_FIELD]: { HF_TOKEN: REDACTED, LOG: 'debug' } },
    });

    expect(core.update).toHaveBeenCalledWith(
      TEST_DEPLOYMENT_ID,
      {
        name: deployment.name,
        modelId: deployment.modelId,
        presetId: TEST_PRESET_ID,
        backend: null,
        activationPolicy: deployment.activationPolicy,
        description: '',
        document: `# Tuned for a single 4090\nthreads: 16\n${ENVIRONMENT_FIELD}:\n  HF_TOKEN: ${STORED_SECRET}\n  LOG: debug\n`,
      },
      KEY_ACTOR
    );
  });

  it('keeps the backend the deployment runs on when it leaves its preset, and reports the settings the swap drops', async () => {
    mocks.deploymentService.getBackend.mockReturnValue(BackendId.VLLM);
    core.previewPresetSwap.mockResolvedValue({ backend: BackendId.VLLM, presetName: null, droppedKeys: ['mmproj'] });

    const answer = await mcp.call('update_deployment', {
      deploymentId: TEST_DEPLOYMENT_ID,
      presetId: null,
      settings: { threads: 16 },
    });
    const definition: unknown = expect.objectContaining({
      presetId: null,
      backend: BackendId.VLLM,
      document: `# Tuned for a single 4090\nthreads: 16\n${ENVIRONMENT_FIELD}:\n  HF_TOKEN: ${STORED_SECRET}\n`,
    });

    expect(core.previewPresetSwap).toHaveBeenCalledWith(TEST_DEPLOYMENT_ID, definition);
    expect(core.update).toHaveBeenCalledWith(TEST_DEPLOYMENT_ID, definition, KEY_ACTOR);
    expect(core.previewPresetSwap.mock.invocationCallOrder[0]).toBeLessThan(core.update.mock.invocationCallOrder[0]);
    expect(answer.result).toMatchObject({ droppedSettings: ['mmproj'] });
  });

  it("refuses a request field with the console's message, before writing", async () => {
    const answer = await mcp.call('update_deployment', {
      deploymentId: TEST_DEPLOYMENT_ID,
      description: 'x'.repeat(513),
    });

    expect(answer.error).toContain('description: Enter no more than 512 characters.');
    expect(core.update).not.toHaveBeenCalled();
  });

  it('refuses a redacted value it cannot resolve, before writing', async () => {
    const answer = await mcp.call('update_deployment', {
      deploymentId: TEST_DEPLOYMENT_ID,
      settings: { apiKey: REDACTED },
    });

    expect(answer.error).toContain(`settings.apiKey: Send the value itself or leave the key out.`);
    expect(core.update).not.toHaveBeenCalled();
  });

  it('enables or disables a deployment as the key, answering its state', async () => {
    deployment.enabled = false;

    const answer = await mcp.call('set_deployment_enabled', { deploymentId: TEST_DEPLOYMENT_ID, enabled: false });

    expect(core.setEnabled).toHaveBeenCalledWith(TEST_DEPLOYMENT_ID, false, KEY_ACTOR);
    expect(answer.result).toEqual({
      deploymentId: TEST_DEPLOYMENT_ID,
      name: 'llama-chat',
      enabled: false,
      state: 'disabled',
    });
  });

  it('starts without evicting, naming each started instance and refused node, and says how to follow them', async () => {
    supervisor.startByHand.mockResolvedValue({
      started: [buildInstance()],
      refused: [{ nodeId: 9, pins: { cpu: true, gpus: [] }, problem: 'Not enough memory' }],
      evicting: [],
    });

    const answer = await mcp.call('start_deployment', { deploymentId: TEST_DEPLOYMENT_ID });

    expect(supervisor.startByHand).toHaveBeenCalledWith(TEST_DEPLOYMENT_ID, KEY_ACTOR, false);
    expect(answer.result).toMatchObject({
      started: [{ nodeName: `rig-${TEST_NODE_ID}` }],
      refused: [{ nodeName: 'rig-9', problem: 'Not enough memory' }],
      note: expect.stringContaining('get_instance') as string,
    });
  });

  it('says where to look when a start brings nothing up', async () => {
    const answer = await mcp.call('start_deployment', { deploymentId: TEST_DEPLOYMENT_ID });

    expect(answer.result).toMatchObject({ started: [], note: expect.stringContaining('get_deployment') as string });
  });

  it('keeps a start answer short however many nodes refuse', async () => {
    supervisor.startByHand.mockResolvedValue({
      started: Array.from({ length: 500 }, (_unused, index) => buildInstance({ instanceKey: `key-${index}` })),
      refused: Array.from({ length: 500 }, (_unused, index) => ({
        nodeId: index,
        pins: { cpu: true, gpus: [] },
        problem: 'x'.repeat(5_000),
      })),
      evicting: [],
    });

    const answer = await mcp.call('start_deployment', { deploymentId: TEST_DEPLOYMENT_ID });

    expect(answer.result).toMatchObject({ startedOmitted: 450, refusedOmitted: 450 });
    expect(answer.length).toBeLessThan(ANSWER_MAX_LENGTH);
  });

  it('stops as the key, warning that an always deployment comes back', async () => {
    mocks.instanceService.findByDeploymentId.mockResolvedValue([buildInstance()]);

    const answer = await mcp.call('stop_deployment', { deploymentId: TEST_DEPLOYMENT_ID });

    expect(supervisor.stopByHand).toHaveBeenCalledWith(TEST_DEPLOYMENT_ID, KEY_ACTOR);
    expect(answer.result).toMatchObject({ stopped: 1, note: expect.stringContaining('Disable it') as string });
  });

  it('says when a restart finds every instance current', async () => {
    requestRestart.mockResolvedValue(false);

    const answer = await mcp.call('restart_deployment', { deploymentId: TEST_DEPLOYMENT_ID });

    expect(requestRestart).toHaveBeenCalledWith(TEST_DEPLOYMENT_ID, KEY_ACTOR);
    expect(answer.result).toMatchObject({
      requested: false,
      note: 'Every instance runs the current settings or is already waiting to relaunch.',
    });
  });
});
