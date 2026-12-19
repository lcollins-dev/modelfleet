import { Logger } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { InstanceState } from '@libs/agent-protocol';
import { NodeState } from '@libs/dto';

import { NodeReadService } from './node-read.service';
import { NodeToolsService } from './node-tools.service';
import { VramLedgerService } from '@/core/ledger/vram-ledger.service';

import { buildApiKey } from '@/test/api-key.factory';
import { buildDeployment } from '@/test/deployment.factory';
import { buildGpu, buildTelemetry } from '@/test/gpu.factory';
import { buildInstance, TEST_DEVICE_KEY, TEST_INSTANCE_KEY } from '@/test/instance.factory';
import { ANSWER_MAX_LENGTH, McpTestClient } from '@/test/mcp-client';
import { McpReadMocks } from '@/test/mcp-read-mocks';
import { buildNode, TEST_NODE_ID } from '@/test/node.factory';

const GIB = 1024 ** 3;
const LONG = 'x'.repeat(5_000);

describe('NodeToolsService', () => {
  let mocks: McpReadMocks;
  let mcp: McpTestClient;

  beforeEach(async () => {
    vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);

    mocks = new McpReadMocks();

    const node = buildNode({ lastSeenDate: new Date(), agentVersion: '1.4.0' });
    const gpus = [buildGpu(TEST_DEVICE_KEY)];
    const instance = buildInstance({ instanceState: InstanceState.READY, deployment: buildDeployment(), node });

    mocks.nodeService.findAndCount.mockResolvedValue([[node], 1]);
    mocks.nodeService.findWithThrow.mockResolvedValue(node);
    mocks.gpuService.findAll.mockResolvedValue(gpus);
    mocks.gpuService.findByNodeId.mockResolvedValue(gpus);
    mocks.telemetryService.getTelemetry.mockReturnValue(buildTelemetry([TEST_DEVICE_KEY], 1, 0));
    mocks.instanceService.findByNodeId.mockResolvedValue([instance]);

    const moduleRef = await mocks.compile([
      NodeReadService,
      NodeToolsService,
      { provide: VramLedgerService, useValue: { headroomFor: vi.fn().mockReturnValue(GIB) } },
    ]);

    mcp = await new McpTestClient().connectProviders([moduleRef.get(NodeToolsService)], buildApiKey());
  });

  it("reads a node's GPUs live, naming each process by the deployment it serves", async () => {
    const { result } = await mcp.call('get_node', { nodeId: TEST_NODE_ID });

    expect(result).toMatchObject({
      name: 'rig-01',
      gpuHeadroomGiB: 1,
      gpus: [
        {
          deviceKey: TEST_DEVICE_KEY,
          vramTotalGiB: 24,
          vramUsedGiB: 12,
          utilisationPercent: 87,
          processes: [{ deploymentName: 'llama-chat', usedGiB: 1 }],
        },
      ],
      instances: [
        { instanceKey: TEST_INSTANCE_KEY, deploymentName: 'llama-chat', devices: ['NVIDIA GeForce RTX 4090'] },
      ],
    });
  });

  it('answers a node that sends no telemetry with no live figures', async () => {
    mocks.telemetryService.getTelemetry.mockReturnValue(null);

    const { result } = await mcp.call('get_node', { nodeId: TEST_NODE_ID });

    expect(result).toMatchObject({ telemetry: { state: null, host: null }, gpus: [{ vramUsedGiB: null }] });
  });

  it("pages the nodes, counting each one's GPUs", async () => {
    const { result } = await mcp.call('list_nodes', { state: [NodeState.ONLINE], page: 1, pageSize: 10 });

    expect(result).toEqual({
      page: 1,
      pages: 1,
      total: 1,
      rows: [expect.objectContaining({ id: TEST_NODE_ID, state: NodeState.ONLINE, gpuCount: 1, vramTotalGiB: 24 })],
    });
  });

  it('keeps a full page of nodes within what an agent can read', async () => {
    const nodes = Array.from({ length: 50 }, (_unused, index) =>
      buildNode({ id: index + 1, name: 'n'.repeat(128), agentVersion: 'v'.repeat(64), lastSeenDate: new Date() })
    );

    mocks.nodeService.findAndCount.mockResolvedValue([nodes, 1_000]);

    const answer = await mcp.call('list_nodes', { page: 1, pageSize: 50 });

    expect(answer.error).toBeUndefined();
    expect(answer).toMatchObject({ result: { total: 1_000 } });
    expect(answer.length).toBeLessThan(ANSWER_MAX_LENGTH);
  });

  it('keeps the largest node within what an agent can read', async () => {
    const deviceKeys = Array.from({ length: 16 }, (_unused, index) => `GPU-${index}`);
    const gpus = deviceKeys.map(deviceKey => buildGpu(deviceKey, { name: 'g'.repeat(128) }));

    mocks.nodeService.findWithThrow.mockResolvedValue(buildNode({ name: 'n'.repeat(128), description: LONG }));
    mocks.gpuService.findAll.mockResolvedValue(gpus);
    mocks.gpuService.findByNodeId.mockResolvedValue(gpus);
    mocks.telemetryService.getTelemetry.mockReturnValue(buildTelemetry(deviceKeys, 64, 100, LONG));
    mocks.instanceService.findByNodeId.mockResolvedValue(
      Array.from({ length: 200 }, (_unused, index) =>
        buildInstance({
          instanceKey: `${index}`,
          message: LONG,
          pins: { cpu: false, gpus: deviceKeys },
          deployment: buildDeployment({ name: 'd'.repeat(128) }),
          node: buildNode({ name: 'n'.repeat(128) }),
        })
      )
    );

    const answer = await mcp.call('get_node', { nodeId: TEST_NODE_ID });

    expect(answer.error).toBeUndefined();
    expect(answer).toMatchObject({ result: { instancesOmitted: 180 } });
    expect(answer.length).toBeLessThan(ANSWER_MAX_LENGTH);
  });
});
