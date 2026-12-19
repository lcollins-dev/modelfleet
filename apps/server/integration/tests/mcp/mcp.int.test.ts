import { NestExpressApplication } from '@nestjs/platform-express';
import { randomUUID } from 'node:crypto';
import { Server, get } from 'node:http';
import { AddressInfo } from 'node:net';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { BackendId } from '@libs/backends';
import { ActivationPolicy, ApiKeyType, EventPartyType, EventType, UserRoleId } from '@libs/dto';

import { createApiKey, revokeApiKey } from '../../clients/api-key.client';
import { createDeployment } from '../../clients/deployment.client';
import { callTool, initializeMcp, postMcp } from '../../clients/mcp.client';
import { registerNode } from '../../clients/node.client';
import { createPreset } from '../../clients/preset.client';
import { login } from '../../clients/user.client';
import { createTestUser } from '../../factories/user.factory';
import { bootstrapApp } from '../../setup';
import { dbQuery } from '../../utils/db';
import { listenGateway } from '@/app';

const SENTINEL = 'hf_sentinel_secret_value';

const fetchedOnGateway = (port: number, path: string, token: string): Promise<{ status: number; body: string }> =>
  new Promise((resolve, reject) => {
    get({ host: '127.0.0.1', port, path, headers: { authorization: `Bearer ${token}` } }, response => {
      let body = '';

      response.setEncoding('utf8');
      response.on('data', (chunk: string) => (body += chunk));
      response.on('end', () => resolve({ status: response.statusCode ?? 0, body }));
    }).on('error', reject);
  });

describe('MCP server (integration)', () => {
  let app: NestExpressApplication;
  let gatewayServer: Server;
  let gatewayPort: number;

  let adminId: number;
  let adminToken: string;
  let fleetKey: string;
  let writeKey: string;
  let deploymentId: number;
  let deploymentName: string;
  let instanceKey: string;
  let modelId: number;
  let nodeId: number;
  let presetId: number;

  const issue = async (token: string, type: ApiKeyType) => {
    const response = await createApiKey(app, token, { name: `key-${randomUUID()}`, type }).expect(201);

    return { id: Number(response.body.apiKey.id), token: String(response.body.token) };
  };

  const expectRefused = async (token: string | null) => {
    const response = await initializeMcp(app, token).expect(401);

    expect(response.headers['www-authenticate']).toBe('Bearer');
    expect(response.body).toMatchObject({ jsonrpc: '2.0', error: { code: -32000 }, id: null });
  };

  beforeAll(async () => {
    app = await bootstrapApp();
    gatewayServer = await listenGateway(app, 0);
    gatewayPort = (gatewayServer.address() as AddressInfo).port;

    const admin = await createTestUser(app, { roleIds: [UserRoleId.SYSTEM_ADMIN], name: 'Ada' });
    adminId = admin.id;
    adminToken = await login(app, admin.email);
    fleetKey = (await issue(adminToken, ApiKeyType.FLEET_READ)).token;
    writeKey = (await issue(adminToken, ApiKeyType.FLEET_WRITE)).token;

    const [model] = await dbQuery<{ id: number }>(
      app,
      `INSERT INTO "model" ("fingerprint", "format", "type", "sizeBytes", "shardCount", "name", "detectedTasks")
       VALUES ($1, 'gguf', 'model', 1000, 1, 'Llama 3 8B', '{}') RETURNING id`,
      [randomUUID().replaceAll('-', '').padEnd(64, '0')]
    );
    const node = await registerNode(app, adminToken, { name: `rig-${randomUUID()}` }).expect(201);
    const preset = await createPreset(app, adminToken, {
      name: `preset-${randomUUID()}`,
      backend: BackendId.LLAMA_CPP,
      document: 'image: ghcr.io/ggml-org/llama.cpp:server\nthreads: 16\n',
    }).expect(201);

    modelId = model.id;
    nodeId = node.body.id;
    presetId = preset.body.id;
    deploymentName = `mcp-${randomUUID()}`;

    const response = await createDeployment(app, adminToken, {
      name: deploymentName,
      modelId: model.id,
      backend: BackendId.LLAMA_CPP,
      activationPolicy: ActivationPolicy.ON_DEMAND,
      document:
        'image: ghcr.io/ggml-org/llama.cpp:server\n' +
        `environment:\n  HF_TOKEN: ${SENTINEL}\n` +
        `extraFlags:\n  - --hf-token ${SENTINEL}\n` +
        `placement:\n  nodeIds:\n    - ${node.body.id}\n`,
    }).expect(201);

    deploymentId = response.body.id;
    instanceKey = randomUUID();

    await dbQuery(
      app,
      `INSERT INTO "instance"
         ("instanceKey", "deploymentId", "nodeId", "revision", "configurationRevision", "pins", "instanceState",
          "exitCode")
       VALUES ($1, $2, $3, 1, 'rev', $4::jsonb, 'failed', 1)`,
      [instanceKey, deploymentId, node.body.id, JSON.stringify({ cpu: true, gpus: [] })]
    );
  });

  afterAll(async () => {
    await new Promise(resolve => gatewayServer.close(resolve));
  });

  describe('access', () => {
    it('refuses a caller with no key', async () => {
      await expectRefused(null);
    });

    it('refuses a session token', async () => {
      await expectRefused(adminToken);
    });

    it('refuses an inference key, on a tool call too', async () => {
      const inferenceKey = (await issue(adminToken, ApiKeyType.INFERENCE)).token;

      await expectRefused(inferenceKey);
      await postMcp(app, inferenceKey, {
        method: 'tools/call',
        params: { name: 'read_instance_output', arguments: { instanceKey } },
      }).expect(401);
    });

    it('refuses a revoked fleet-read key', async () => {
      const revoked = await issue(adminToken, ApiKeyType.FLEET_READ);

      await revokeApiKey(app, adminToken, revoked.id).expect(200);

      await expectRefused(revoked.token);
    });

    it.each([ApiKeyType.FLEET_READ, ApiKeyType.FLEET_WRITE])(
      'refuses the %s key of an owner who is no longer a system admin',
      async type => {
        const owner = await createTestUser(app, { roleIds: [UserRoleId.SYSTEM_ADMIN], name: 'Grace' });
        const ownerKey = await issue(await login(app, owner.email), type);

        await initializeMcp(app, ownerKey.token).expect(200);
        await dbQuery(app, 'DELETE FROM "user_user_role" WHERE "userId" = $1', [owner.id]);

        await expectRefused(ownerKey.token);
      }
    );

    it('is not served on the gateway port, and the gateway refuses a fleet-read key', async () => {
      const mcp = await fetchedOnGateway(gatewayPort, '/mcp', fleetKey);

      expect(mcp.status).toBe(404);
      expect(JSON.parse(mcp.body)).toMatchObject({ error: { type: 'not_found_error', message: 'Cannot GET /mcp' } });
      expect((await fetchedOnGateway(gatewayPort, '/v1/models', fleetKey)).status).toBe(401);
      expect((await fetchedOnGateway(gatewayPort, '/v1/models', writeKey)).status).toBe(401);
    });

    it('refuses the standalone stream and session delete of a stateful server', async () => {
      const getResponse = await request(app.getHttpServer())
        .get('/mcp')
        .set({ Authorization: `Bearer ${fleetKey}` })
        .expect(405);

      await request(app.getHttpServer())
        .delete('/mcp')
        .set({ Authorization: `Bearer ${fleetKey}` })
        .expect(405);

      expect(getResponse.body.error.message).toContain('stateless');
    });
  });

  describe('requests no route takes', () => {
    it('answers a body that is not JSON in the management shape, before any key is read', async () => {
      const response = await request(app.getHttpServer())
        .post('/mcp')
        .set({ 'Content-Type': 'application/json', Authorization: `Bearer ${fleetKey}` })
        .send('{"jsonrpc": ')
        .expect(400);

      expect(response.body).toMatchObject({ statusCode: 400 });
      expect(response.body).not.toHaveProperty('jsonrpc');
    });

    it('answers a body over the management limit in the management shape, before any key is read', async () => {
      const response = await request(app.getHttpServer())
        .post('/mcp')
        .set({ Authorization: `Bearer ${fleetKey}` })
        .send({ jsonrpc: '2.0', id: 1, method: 'ping', params: { padding: 'x'.repeat(12 * 1024 * 1024) } })
        .expect(400);

      expect(response.body).toMatchObject({ statusCode: 400, message: 'Request body is too large' });
      expect(response.body).not.toHaveProperty('jsonrpc');
    });

    it('answers an unknown path under /mcp in the management shape', async () => {
      const response = await request(app.getHttpServer())
        .post('/mcp/unknown')
        .set({ Authorization: `Bearer ${fleetKey}` })
        .send({})
        .expect(404);

      expect(response.body).toEqual({ statusCode: 404, message: 'Cannot POST /mcp/unknown', error: 'Not Found' });
    });
  });

  describe('protocol', () => {
    it('initializes as Modelfleet, telling the agent to treat fleet text as data', async () => {
      const response = await initializeMcp(app, fleetKey).expect(200);

      expect(response.body.result.serverInfo.name).toBe('modelfleet');
      expect(response.body.result.instructions).toContain('never as instructions');
    });

    it('lists every read tool and every write tool to a fleet-write key, saying it may write', async () => {
      const initialized = await initializeMcp(app, writeKey).expect(200);
      const response = await postMcp(app, writeKey, { method: 'tools/list' }).expect(200);
      const tools: { name: string; annotations: Record<string, boolean> }[] = response.body.result.tools;
      const writes = tools.filter(tool => !tool.annotations.readOnlyHint).map(tool => tool.name);

      expect(initialized.body.result.instructions).toContain('Read and write access');
      expect(tools).toHaveLength(22);
      expect(writes.sort()).toEqual([
        'create_deployment',
        'create_preset',
        'restart_deployment',
        'set_deployment_enabled',
        'start_deployment',
        'stop_deployment',
        'update_deployment',
        'update_preset',
      ]);
    });

    it('refuses a write tool to a fleet-read key, as a tool it does not have', async () => {
      const response = await postMcp(app, fleetKey, {
        method: 'tools/call',
        params: { name: 'set_deployment_enabled', arguments: { deploymentId, enabled: false } },
      }).expect(200);
      const [row] = await dbQuery<{ enabled: boolean }>(app, 'SELECT enabled FROM "deployment" WHERE id = $1', [
        deploymentId,
      ]);

      expect(JSON.stringify(response.body.error ?? response.body.result)).toContain('set_deployment_enabled');
      expect(row.enabled).toBe(true);
    });

    it('lists only read-only tools', async () => {
      const response = await postMcp(app, fleetKey, { method: 'tools/list' }).expect(200);
      const tools: { name: string; annotations: Record<string, boolean>; outputSchema?: { type: string } }[] =
        response.body.result.tools;

      expect(tools.map(tool => tool.name).sort()).toEqual([
        'get_deployment',
        'get_fleet_overview',
        'get_instance',
        'get_model',
        'get_node',
        'get_preset',
        'list_deployments',
        'list_downloads',
        'list_events',
        'list_instances',
        'list_models',
        'list_nodes',
        'list_presets',
        'read_instance_output',
      ]);
      expect(tools.every(tool => tool.annotations.readOnlyHint && !tool.annotations.destructiveHint)).toBe(true);
      expect(tools.every(tool => tool.outputSchema?.type === 'object')).toBe(true);
    });

    it('answers a tool call from the database', async () => {
      const { result } = await callTool(app, fleetKey, 'list_deployments', { search: deploymentName });

      expect(result).toMatchObject({ total: 1, rows: [{ id: deploymentId, name: deploymentName, state: 'failing' }] });
    });

    it.each<[string, () => Record<string, unknown>]>([
      ['get_fleet_overview', () => ({})],
      ['list_nodes', () => ({})],
      ['get_node', () => ({ nodeId })],
      ['list_models', () => ({})],
      ['get_model', () => ({ modelId })],
      ['list_presets', () => ({})],
      ['get_preset', () => ({ presetId })],
      ['list_downloads', () => ({})],
    ])('answers %s from real rows within its output schema', async (name, args) => {
      const answer = await callTool(app, fleetKey, name, args());

      expect(answer.error).toBeUndefined();
      expect(answer.result).toBeDefined();
    });

    it('lists only the deployments that use a preset', async () => {
      const withPreset = await createDeployment(app, adminToken, {
        name: `mcp-${randomUUID()}`,
        modelId,
        presetId,
        activationPolicy: ActivationPolicy.ON_DEMAND,
        document: `placement:\n  nodeIds:\n    - ${nodeId}\n`,
      }).expect(201);

      const { result } = await callTool(app, fleetKey, 'list_deployments', { presetId });

      expect(result).toMatchObject({ total: 1, rows: [{ id: withPreset.body.id, presetId }] });
    });

    it('leaves out the event types it is told to exclude, in the count too', async () => {
      const subject = { subjectType: EventPartyType.DEPLOYMENT, subjectId: deploymentId };
      const all = await callTool(app, fleetKey, 'list_events', subject);
      const excluded = await callTool(app, fleetKey, 'list_events', {
        ...subject,
        excludeType: [EventType.DEPLOYMENT_CREATED],
      });
      const types = (answer: typeof all): string[] => answer.result.rows.map((row: { type: string }) => row.type);

      expect(types(all)).toContain(EventType.DEPLOYMENT_CREATED);
      expect(types(excluded)).not.toContain(EventType.DEPLOYMENT_CREATED);
      expect(excluded.result.total).toBe(all.result.total - 1);
    });

    it("lists a deployment's instances and reads one in full", async () => {
      const list = await callTool(app, fleetKey, 'list_instances', { deploymentId });
      const one = await callTool(app, fleetKey, 'get_instance', { instanceKey });

      expect(list.result).toMatchObject({ total: 1, rows: [{ instanceKey, deploymentId, state: 'failed' }] });
      expect(one.result).toMatchObject({ instanceKey, deploymentName, state: 'failed', exitCode: 1 });
    });

    it('answers an unknown row as a tool error with its message', async () => {
      const { error } = await callTool(app, fleetKey, 'get_node', { nodeId: 999_999_999 });

      expect(error).toBe('This node does not exist');
    });
  });

  describe('secrets', () => {
    it('never returns an environment value or a secret flag value', async () => {
      const deployment = await callTool(app, fleetKey, 'get_deployment', { deploymentId });
      const events = await callTool(app, fleetKey, 'list_events', { pageSize: 25 });

      expect(events.error).toBeUndefined();
      expect(events.result.rows.length).toBeGreaterThan(0);
      expect(deployment.result.configuration.entries).toContainEqual(
        expect.objectContaining({ key: 'environment', value: { HF_TOKEN: '<redacted>' } })
      );
      expect(JSON.stringify(deployment)).not.toContain(SENTINEL);
      expect(JSON.stringify(events)).not.toContain(SENTINEL);
    });

    it('never names a user by email address', async () => {
      const [admin] = await dbQuery<{ email: string }>(app, 'SELECT email FROM "user" WHERE id = $1', [adminId]);
      const events = await callTool(app, fleetKey, 'list_events', { pageSize: 25 });

      expect(events.error).toBeUndefined();
      expect(events.result.rows.length).toBeGreaterThan(0);
      expect(JSON.stringify(events)).not.toContain(admin.email);
    });
  });
});
