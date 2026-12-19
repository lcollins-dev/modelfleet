import { NestExpressApplication } from '@nestjs/platform-express';
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';

import { BackendId } from '@libs/backends';
import { ActivationPolicy, ApiKeyType, EventDto, EventPartyType, EventType, UserRoleId } from '@libs/dto';

import { createApiKey } from '../../clients/api-key.client';
import { createDeployment } from '../../clients/deployment.client';
import { getEventList } from '../../clients/event.client';
import { callTool } from '../../clients/mcp.client';
import { createPreset } from '../../clients/preset.client';
import { login } from '../../clients/user.client';
import { createTestUser } from '../../factories/user.factory';
import { bootstrapApp } from '../../setup';
import { dbQuery } from '../../utils/db';
import { deployOnCard, registerNodeWithCard, reportCard } from '../../utils/ledger';

const SENTINEL = 'hf_sentinel_secret_value';
const DEVICE_KEY = 'GPU-0a0a0a0a-1111-2222-3333-444444444444';
const COMMENT = '# Tuned for a single 4090';

describe('MCP write tools (integration)', () => {
  let app: NestExpressApplication;
  let adminToken: string;
  let keyId: number;
  let keyName: string;
  let writeKey: string;
  let modelId: number;
  let nodeId: number;

  const documentOf = async (table: 'deployment' | 'preset', id: number): Promise<string> =>
    (await dbQuery<{ document: string }>(app, `SELECT document FROM "${table}" WHERE id = $1`, [id]))[0].document;

  const actorsOf = (type: EventType, subjectId: number) =>
    dbQuery<{ actorType: string; actorId: string }>(
      app,
      'SELECT "actorType", "actorId" FROM "event" WHERE type = $1 AND "subjectId" = $2',
      [type, `${subjectId}`]
    );

  const expectWrittenByKey = async (type: EventType, subjectId: number) => {
    expect(await actorsOf(type, subjectId)).toEqual([{ actorType: EventPartyType.API_KEY, actorId: `${keyId}` }]);
  };

  /** Each group writes as a key of its own, so none spends another's write limit. */
  const issueWriteKey = async () => {
    keyName = `writer-${randomUUID()}`;

    const issued = await createApiKey(app, adminToken, { name: keyName, type: ApiKeyType.FLEET_WRITE }).expect(201);

    keyId = Number(issued.body.apiKey.id);
    writeKey = String(issued.body.token);
  };

  beforeAll(async () => {
    app = await bootstrapApp();

    const admin = await createTestUser(app, { roleIds: [UserRoleId.SYSTEM_ADMIN] });
    adminToken = await login(app, admin.email);

    const [model] = await dbQuery<{ id: number }>(
      app,
      `INSERT INTO "model" ("fingerprint", "format", "type", "sizeBytes", "shardCount", "name", "detectedTasks")
       VALUES ($1, 'gguf', 'model', 1000, 1, 'Llama 3 8B', '{}') RETURNING id`,
      [randomUUID().replaceAll('-', '').padEnd(64, '0')]
    );

    modelId = model.id;
    nodeId = await registerNodeWithCard(app, adminToken, DEVICE_KEY);
  });

  describe('deployments', () => {
    let deploymentId: number;

    beforeAll(async () => {
      await issueWriteKey();

      const response = await createDeployment(app, adminToken, {
        name: `console-${randomUUID()}`,
        modelId,
        backend: BackendId.LLAMA_CPP,
        activationPolicy: ActivationPolicy.ON_DEMAND,
        document:
          `${COMMENT}\nimage: ghcr.io/ggml-org/llama.cpp:server\nthreads: 16\n` +
          `environment:\n  HF_TOKEN: ${SENTINEL}\n` +
          `placement:\n  nodeIds:\n    - ${nodeId}\n`,
      }).expect(201);

      deploymentId = response.body.id;
    });

    it('creates a deployment as the key, from settings written as YAML', async () => {
      const name = `agent-${randomUUID()}`;
      const { result, error } = await callTool(app, writeKey, 'create_deployment', {
        name,
        modelId,
        backend: BackendId.LLAMA_CPP,
        activationPolicy: ActivationPolicy.ON_DEMAND,
        settings: { image: 'ghcr.io/ggml-org/llama.cpp:server', placement: { nodeIds: [nodeId] } },
      });

      expect(error).toBeUndefined();
      expect(result.deployment).toMatchObject({ name, backend: BackendId.LLAMA_CPP });
      await expectWrittenByKey(EventType.DEPLOYMENT_CREATED, result.deployment.id);
    });

    it('changes one setting, leaving the other keys, the comments and the secret as they were', async () => {
      const { error } = await callTool(app, writeKey, 'update_deployment', {
        deploymentId,
        settings: { threads: 8, environment: { HF_TOKEN: '<redacted>' } },
      });

      expect(error).toBeUndefined();
      expect(await documentOf('deployment', deploymentId)).toBe(
        `${COMMENT}\nimage: ghcr.io/ggml-org/llama.cpp:server\nthreads: 8\n` +
          `environment:\n  HF_TOKEN: ${SENTINEL}\n` +
          `placement:\n  nodeIds:\n    - ${nodeId}\n`
      );
      await expectWrittenByKey(EventType.DEPLOYMENT_UPDATED, deploymentId);
    });

    it('refuses a taken name and an invalid setting, naming each field', async () => {
      const taken = await createDeployment(app, adminToken, {
        name: `taken-${randomUUID()}`,
        modelId,
        backend: BackendId.LLAMA_CPP,
        activationPolicy: ActivationPolicy.ON_DEMAND,
        document: `image: ghcr.io/ggml-org/llama.cpp:server\nplacement:\n  nodeIds:\n    - ${nodeId}\n`,
      }).expect(201);
      const [row] = await dbQuery<{ name: string }>(app, 'SELECT name FROM "deployment" WHERE id = $1', [
        taken.body.id,
      ]);

      const nameRefusal = await callTool(app, writeKey, 'update_deployment', { deploymentId, name: row.name });
      const settingRefusal = await callTool(app, writeKey, 'update_deployment', {
        deploymentId,
        settings: { threads: 0 },
      });
      const placementRefusal = await callTool(app, writeKey, 'update_deployment', {
        deploymentId,
        settings: { placement: null },
      });

      expect(nameRefusal.error).toBe('Refused:\nname: A deployment with this name already exists');
      expect(settingRefusal.error).toMatch(/^Refused:\nsettings\.threads: /);
      expect(placementRefusal.error).toBe(
        "Refused:\nsettings.placement: Choose a node's CPU or one or more of its GPUs."
      );
    });

    it('disables and enables a deployment as the key', async () => {
      const disabled = await callTool(app, writeKey, 'set_deployment_enabled', { deploymentId, enabled: false });
      const enabled = await callTool(app, writeKey, 'set_deployment_enabled', { deploymentId, enabled: true });

      expect(disabled.result).toMatchObject({ enabled: false, state: 'disabled' });
      expect(enabled.result).toMatchObject({ enabled: true });
      await expectWrittenByKey(EventType.DEPLOYMENT_DISABLED, deploymentId);
      await expectWrittenByKey(EventType.DEPLOYMENT_ENABLED, deploymentId);
    });

    it('records each write against the key, by its name in the console and in list_events', async () => {
      const written = await callTool(app, writeKey, 'update_deployment', { deploymentId, description: 'By the agent' });

      expect(written.error).toBeUndefined();

      const console = await getEventList(app, adminToken, {
        type: [EventType.DEPLOYMENT_UPDATED],
        subjectType: EventPartyType.DEPLOYMENT,
        subjectId: `${deploymentId}`,
      }).expect(200);
      const listed = await callTool(app, writeKey, 'list_events', {
        type: [EventType.DEPLOYMENT_UPDATED],
        subjectType: EventPartyType.DEPLOYMENT,
        subjectId: deploymentId,
      });
      const events = console.body.eventList as EventDto[];

      expect(events[0]).toMatchObject({ actorType: EventPartyType.API_KEY, actorId: `${keyId}`, actorName: keyName });
      expect(listed.result.rows[0].actor).toContain(keyName);
    });
  });

  describe('running', () => {
    let deploymentId: number;

    beforeAll(async () => {
      await issueWriteKey();

      const cardNode = await registerNodeWithCard(app, adminToken, DEVICE_KEY);

      deploymentId = await deployOnCard(app, adminToken, cardNode, DEVICE_KEY);

      await reportCard(app, cardNode, DEVICE_KEY);
    });

    it('starts on a node with room as the key, then relaunches what runs on older settings, then stops', async () => {
      const started = await callTool(app, writeKey, 'start_deployment', { deploymentId });

      expect(started.error).toBeUndefined();
      expect(started.result).toMatchObject({ started: [{ instanceKey: expect.any(String) as string }], refused: [] });
      await expectWrittenByKey(EventType.INSTANCE_STARTED, deploymentId);

      const current = await callTool(app, writeKey, 'restart_deployment', { deploymentId });

      expect(current.result).toMatchObject({ requested: false });

      await callTool(app, writeKey, 'update_deployment', { deploymentId, settings: { contextSize: 2048 } });

      const restarted = await callTool(app, writeKey, 'restart_deployment', { deploymentId });

      expect(restarted.result).toMatchObject({ requested: true });
      await expectWrittenByKey(EventType.DEPLOYMENT_RESTART_REQUESTED, deploymentId);

      const stopped = await callTool(app, writeKey, 'stop_deployment', { deploymentId });

      expect(stopped.result).toMatchObject({ stopped: 1, note: null });
      await expectWrittenByKey(EventType.INSTANCE_STOPPED, deploymentId);
    });

    it('answers a start that brings nothing up with each node and its reason', async () => {
      const crowded = await registerNodeWithCard(app, adminToken, DEVICE_KEY);
      const crowdedDeployment = await deployOnCard(app, adminToken, crowded, DEVICE_KEY);

      const { result } = await callTool(app, writeKey, 'start_deployment', { deploymentId: crowdedDeployment });

      expect(result).toMatchObject({
        started: [],
        refused: [{ nodeName: expect.any(String) as string, problem: expect.any(String) as string }],
        note: expect.stringContaining('get_deployment') as string,
      });
    });
  });

  describe('presets', () => {
    let presetId: number;

    beforeAll(async () => {
      await issueWriteKey();

      const response = await createPreset(app, adminToken, {
        name: `preset-${randomUUID()}`,
        backend: BackendId.LLAMA_CPP,
        document: `${COMMENT}\nimage: ghcr.io/ggml-org/llama.cpp:server\nthreads: 16\nenvironment:\n  HF_TOKEN: ${SENTINEL}\n`,
      }).expect(201);

      presetId = response.body.id;

      for (const threads of [null, 4]) {
        await createDeployment(app, adminToken, {
          name: `inherits-${randomUUID()}`,
          modelId,
          presetId,
          activationPolicy: ActivationPolicy.ON_DEMAND,
          document: `${threads === null ? '' : `threads: ${threads}\n`}placement:\n  nodeIds:\n    - ${nodeId}\n`,
        }).expect(201);
      }
    });

    it('creates a preset as the key', async () => {
      const { result, error } = await callTool(app, writeKey, 'create_preset', {
        name: `agent-preset-${randomUUID()}`,
        backend: BackendId.LLAMA_CPP,
        settings: { threads: 8 },
      });

      expect(error).toBeUndefined();
      await expectWrittenByKey(EventType.PRESET_CREATED, result.preset.id);
    });

    it('changes one setting, keeping comments and the secret, and counts the deployments inheriting it', async () => {
      const { result, error } = await callTool(app, writeKey, 'update_preset', {
        presetId,
        settings: { threads: 8, environment: { HF_TOKEN: '<redacted>' } },
      });

      expect(error).toBeUndefined();
      expect(result.impact).toEqual({
        deployments: 2,
        affectedDeployments: 1,
        changedFields: [{ key: 'threads', inheritingDeployments: 1 }],
        changedFieldsOmitted: 0,
      });
      expect(await documentOf('preset', presetId)).toBe(
        `${COMMENT}\nimage: ghcr.io/ggml-org/llama.cpp:server\nthreads: 8\nenvironment:\n  HF_TOKEN: ${SENTINEL}\n`
      );
      expect(JSON.stringify(result)).not.toContain(SENTINEL);
      await expectWrittenByKey(EventType.PRESET_UPDATED, presetId);
    });

    it('refuses placement in a preset under settings', async () => {
      const { error } = await callTool(app, writeKey, 'update_preset', {
        presetId,
        settings: { placement: { nodeIds: [nodeId] } },
      });

      expect(error).toBe(
        'Refused:\nsettings.placement: Presets cannot include placement. Choose devices for each deployment.'
      );
    });
  });
});
