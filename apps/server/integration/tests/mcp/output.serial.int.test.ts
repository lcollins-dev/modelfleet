import { NestExpressApplication } from '@nestjs/platform-express';
import { randomUUID } from 'node:crypto';
import { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';

import {
  AGENT_SOCKET_PATH,
  AgentMessageType,
  InstanceState,
  PROTOCOL_VERSION,
  encodeAgentMessage,
} from '@libs/agent-protocol';
import { BackendId } from '@libs/backends';
import { ActivationPolicy, ApiKeyType, EventType, UserRoleId } from '@libs/dto';

import { createApiKey } from '../../clients/api-key.client';
import { createDeployment } from '../../clients/deployment.client';
import { callTool } from '../../clients/mcp.client';
import { registerNode } from '../../clients/node.client';
import { login } from '../../clients/user.client';
import { createTestUser } from '../../factories/user.factory';
import { bootstrapApp } from '../../setup';
import { dbQuery } from '../../utils/db';
import { FakeLogsRelay, RELAY_TOKEN } from '../../utils/fake-logs-relay';

const SENTINEL = 'sentinel-secret-value-0123456789';

// The relay answers on a port of its own and the agent holds a socket, so this file owns its app.
describe('MCP instance output (integration, serial)', () => {
  let app: NestExpressApplication;
  let relay: FakeLogsRelay;
  let socket: WebSocket;
  let keyId: number;
  let fleetKey: string;
  let deploymentId: number;
  let instanceKey: string;
  let disconnectedKey: string;

  const insertInstance = async (nodeId: number, state: InstanceState, message: string | null) => {
    const key = randomUUID();

    await dbQuery(
      app,
      `INSERT INTO "instance"
         ("instanceKey", "deploymentId", "nodeId", "revision", "configurationRevision", "pins", "instanceState", "message")
       VALUES ($1, $2, $3, 1, 'rev', $4::jsonb, $5, $6)`,
      [key, deploymentId, nodeId, JSON.stringify({ cpu: true, gpus: [] }), state, message]
    );

    return key;
  };

  beforeAll(async () => {
    app = await bootstrapApp();
    await app.listen(0);

    relay = new FakeLogsRelay(
      '2026-10-15T14:02:11.123456789Z main: loading model\n' +
        `2026-10-15T14:02:11.500000000Z non-default args: {'hf_token': '${SENTINEL}'}\n` +
        `2026-10-15T14:02:12.000000000Z env HF_TOKEN=${SENTINEL}\n` +
        '2026-10-15T14:02:13.000000000Z main: server is listening\n'
    );
    await relay.listen();

    const admin = await createTestUser(app, { roleIds: [UserRoleId.SYSTEM_ADMIN] });
    const adminToken = await login(app, admin.email);
    const key = await createApiKey(app, adminToken, {
      name: `key-${randomUUID()}`,
      type: ApiKeyType.FLEET_READ,
    }).expect(201);

    keyId = Number(key.body.apiKey.id);
    fleetKey = String(key.body.token);

    const node = await registerNode(app, adminToken, { name: `node-${randomUUID()}` }).expect(201);
    const offline = await registerNode(app, adminToken, { name: `node-${randomUUID()}` }).expect(201);

    const address = app.getHttpServer().address() as AddressInfo;
    socket = new WebSocket(`ws://127.0.0.1:${address.port}${AGENT_SOCKET_PATH}`);

    await new Promise<void>((resolve, reject) => {
      socket.once('open', resolve);
      socket.once('error', reject);
    });

    socket.send(
      encodeAgentMessage(AgentMessageType.HELLO, {
        nodeKey: node.body.nodeKey,
        secret: node.body.secret,
        agentVersion: 'integration',
        protocolVersions: [PROTOCOL_VERSION],
        relay: { url: relay.url, token: RELAY_TOKEN },
      })
    );

    await new Promise<void>(resolve => socket.once('message', () => resolve()));

    const [model] = await dbQuery<{ id: number }>(
      app,
      `INSERT INTO "model" ("fingerprint", "format", "type", "sizeBytes", "shardCount", "name")
       VALUES ($1, 'gguf', 'model', 1000, 1, 'Llama 3 8B') RETURNING id`,
      [randomUUID().replaceAll('-', '').padEnd(64, '0')]
    );

    const deployment = await createDeployment(app, adminToken, {
      name: `chat-${randomUUID()}`,
      modelId: model.id,
      backend: BackendId.LLAMA_CPP,
      activationPolicy: ActivationPolicy.ON_DEMAND,
      document:
        'image: ghcr.io/ggml-org/llama.cpp:server\n' +
        `environment:\n  HF_TOKEN: ${SENTINEL}\n` +
        `placement:\n  nodeIds:\n    - ${node.body.id}\n`,
    }).expect(201);

    deploymentId = deployment.body.id;

    await dbQuery(
      app,
      `UPDATE "deployment" SET "launchFailures" = 1, "lastLaunchFailure" = $2, "lastLaunchFailureDate" = now()
       WHERE "id" = $1`,
      [deploymentId, `error: could not authenticate with ${SENTINEL}`]
    );

    instanceKey = await insertInstance(node.body.id, InstanceState.READY, `token ${SENTINEL} refused`);
    disconnectedKey = await insertInstance(offline.body.id, InstanceState.READY, null);
  });

  afterAll(async () => {
    socket.close();

    await relay.close();
    await app.close();
  });

  it("reads the instance's output with its deployment's secrets scrubbed, and records the read under the key", async () => {
    const answer = await callTool(app, fleetKey, 'read_instance_output', { instanceKey });

    expect(answer.error).toBeUndefined();
    expect(answer.result).toMatchObject({ instanceKey, deploymentId, lines: 4, reachesStart: true });
    expect(answer.text).toContain('2026-10-15T14:02:11.123Z  main: loading model');
    expect(answer.text).toContain('env HF_TOKEN=<redacted>');
    expect(JSON.stringify(answer)).not.toContain(SENTINEL);
    expect(relay.urls).toContain(`/logs/${instanceKey}?tail=200`);

    const events = await dbQuery<{ actorType: string; actorId: string }>(
      app,
      `SELECT "actorType", "actorId" FROM "event" WHERE "type" = $1 AND "detail"->>'instanceKey' = $2`,
      [EventType.INSTANCE_OUTPUT_READ, instanceKey]
    );

    expect(events).toEqual([{ actorType: 'api-key', actorId: `${keyId}` }]);
  });

  it("scrubs the instance's message and the deployment's last failure of the same secrets", async () => {
    const instance = await callTool(app, fleetKey, 'get_instance', { instanceKey });
    const deployment = await callTool(app, fleetKey, 'get_deployment', { deploymentId });

    expect(instance.result.message).toBe('token <redacted> refused');
    expect(deployment.result.lastLaunchFailure).toBe('error: could not authenticate with <redacted>');
    expect(JSON.stringify([instance, deployment])).not.toContain(SENTINEL);
  });

  it('answers an instance on a disconnected node as a tool error', async () => {
    const answer = await callTool(app, fleetKey, 'read_instance_output', { instanceKey: disconnectedKey });

    expect(answer.error).toBe('Cannot load output because the node is disconnected');
  });
});
