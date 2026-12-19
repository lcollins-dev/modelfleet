import { Logger } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { InstanceState } from '@libs/agent-protocol';
import { DownloadState, NodeState } from '@libs/dto';

import { NodeReadService } from '../node/node-read.service';
import { FleetReadService } from './fleet-read.service';
import { FleetToolsService } from './fleet-tools.service';
import { DownloadService } from '@/core/download/download.service';
import { EventService } from '@/core/event/event.service';
import { VramLedgerService } from '@/core/ledger/vram-ledger.service';
import { ModelService } from '@/core/model/model.service';

import { buildApiKey } from '@/test/api-key.factory';
import { buildDeployment } from '@/test/deployment.factory';
import { buildGpu, buildTelemetry } from '@/test/gpu.factory';
import { buildInstance, TEST_DEVICE_KEY } from '@/test/instance.factory';
import { ANSWER_MAX_LENGTH, McpTestClient } from '@/test/mcp-client';
import { McpReadMocks } from '@/test/mcp-read-mocks';
import { buildNode, TEST_NODE_ID } from '@/test/node.factory';

describe('FleetToolsService', () => {
  let mocks: McpReadMocks;
  let mcp: McpTestClient;

  beforeEach(async () => {
    vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);

    mocks = new McpReadMocks();

    const node = buildNode({ lastSeenDate: new Date(), agentVersion: '1.4.0' });

    mocks.nodeService.findAll.mockResolvedValue([node]);
    mocks.gpuService.findAll.mockResolvedValue([buildGpu(TEST_DEVICE_KEY)]);
    mocks.telemetryService.getTelemetry.mockReturnValue(buildTelemetry([TEST_DEVICE_KEY], 1, 0));
    mocks.instanceService.findAll.mockResolvedValue([
      buildInstance({ instanceState: InstanceState.READY, deployment: buildDeployment(), node }),
    ]);
    mocks.deploymentService.findAll.mockResolvedValue([buildDeployment(), buildDeployment({ id: 4, enabled: false })]);

    const moduleRef = await mocks.compile([
      NodeReadService,
      FleetReadService,
      FleetToolsService,
      { provide: VramLedgerService, useValue: {} },
      { provide: ModelService, useValue: { findAndCount: vi.fn().mockResolvedValue([[], 9]) } },
      {
        provide: DownloadService,
        useValue: {
          countByState: vi.fn().mockResolvedValue({
            [DownloadState.ACTIVE]: 1,
            [DownloadState.FAILED]: 2,
            [DownloadState.STOPPED]: 0,
            [DownloadState.COMPLETED]: 5,
          }),
        },
      },
      { provide: EventService, useValue: { findAndCount: vi.fn().mockResolvedValue([[], 3]) } },
    ]);

    mcp = await new McpTestClient().connectProviders([moduleRef.get(FleetToolsService)], buildApiKey());
  });

  it('counts the fleet, and the VRAM each node has in use', async () => {
    const { result } = await mcp.call('get_fleet_overview');

    expect(result).toMatchObject({
      nodes: { [NodeState.ONLINE]: 1, [NodeState.OFFLINE]: 0 },
      gpus: { total: 1, vramTotalGiB: 24 },
      deployments: { running: 1, disabled: 1, failing: 0, stopped: 0 },
      instances: { ready: 1, starting: 0, failed: 0 },
      models: 9,
      downloads: { active: 1, failed: 2 },
      lastDay: { warnings: 3, errors: 3 },
      nodeList: [{ id: TEST_NODE_ID, name: 'rig-01', vramTotalGiB: 24, vramUsedGiB: 12 }],
      nodesOmitted: 0,
    });
  });

  it('keeps the overview of a large fleet within what an agent can read', async () => {
    mocks.nodeService.findAll.mockResolvedValue(
      Array.from({ length: 500 }, (_unused, index) => buildNode({ id: index + 1, name: 'n'.repeat(128) }))
    );

    const answer = await mcp.call('get_fleet_overview');

    expect(answer).toMatchObject({ result: { nodesOmitted: 450 } });
    expect(answer.length).toBeLessThan(ANSWER_MAX_LENGTH);
  });
});
