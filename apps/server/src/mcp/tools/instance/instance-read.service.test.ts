import { InternalServerErrorException, Logger, NotFoundException } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { InstanceState } from '@libs/agent-protocol';
import { BackendId, ENVIRONMENT_FIELD } from '@libs/backends';
import { ConfigurationSource } from '@libs/dto';

import { InstanceReadService } from './instance-read.service';

import { REDACTED } from '../../redaction/configuration-redactor';
import { buildDeployment } from '@/test/deployment.factory';
import { buildGpu, buildTelemetry } from '@/test/gpu.factory';
import { buildInstance, TEST_DEVICE_KEY, TEST_INSTANCE_KEY } from '@/test/instance.factory';
import { McpReadMocks } from '@/test/mcp-read-mocks';
import { buildNode, TEST_NODE_ID } from '@/test/node.factory';

const SENTINEL = 'sentinel-secret-value';
const ESC = '\u001b';

describe('InstanceReadService', () => {
  let mocks: McpReadMocks;
  let reads: InstanceReadService;

  const resident = (overrides = {}) =>
    buildInstance({ deployment: buildDeployment(), node: buildNode(), ...overrides });

  beforeEach(async () => {
    mocks = new McpReadMocks();
    mocks.deploymentService.resolveConfiguration.mockReturnValue({
      backend: BackendId.LLAMA_CPP,
      configuration: {},
      entries: [
        {
          key: ENVIRONMENT_FIELD,
          value: { HF_TOKEN: SENTINEL },
          source: ConfigurationSource.DEPLOYMENT,
          modelled: true,
        },
      ],
    });
    mocks.gpuService.findAll.mockResolvedValue([buildGpu(TEST_DEVICE_KEY)]);
    mocks.gpuService.findByNodeId.mockResolvedValue([buildGpu(TEST_DEVICE_KEY)]);

    reads = (await mocks.compile([])).get(InstanceReadService);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('summaries', () => {
    it("names each instance's GPUs, and scrubs its message of terminal codes and its deployment's secrets", async () => {
      const { list, omitted } = await reads.summaries(
        [resident({ message: `${ESC}[31mfailed${ESC}[0m with key ${SENTINEL}` }), resident({ instanceKey: 'b' })],
        1
      );

      expect(omitted).toBe(1);
      expect(list).toEqual([
        expect.objectContaining({
          instanceKey: TEST_INSTANCE_KEY,
          deploymentName: 'llama-chat',
          nodeName: 'rig-01',
          devices: ['NVIDIA GeForce RTX 4090'],
          message: `failed with key ${REDACTED}`,
        }),
      ]);
    });

    it("resolves each deployment's secrets once per read", async () => {
      await reads.summaries([resident({ message: 'a' }), resident({ instanceKey: 'b', message: 'b' })], 20);

      expect(mocks.deploymentService.resolveConfiguration).toHaveBeenCalledTimes(1);
    });

    it('cuts a long message to 200 characters', async () => {
      const { list } = await reads.summaries([resident({ message: 'x'.repeat(512) })], 1);

      expect(list[0].message).toHaveLength(203);
    });
  });

  describe('page', () => {
    beforeEach(() => {
      mocks.instanceService.findAll.mockResolvedValue([
        resident({ instanceKey: 'c', node: buildNode({ name: 'rig-02' }) }),
        resident({ instanceKey: 'b', instanceState: InstanceState.FAILED }),
        resident({ instanceKey: 'a', instanceState: InstanceState.READY }),
      ]);
    });

    it('orders by node name, then by key', async () => {
      const { rows, total } = await reads.page({ page: 1, pageSize: 20 });

      expect(total).toBe(3);
      expect(rows.map(row => row.instanceKey)).toEqual(['a', 'b', 'c']);
    });

    it('filters by state and by older settings before paging', async () => {
      mocks.instanceService.isOnOlderSettings.mockImplementation(
        (instance: { instanceKey: string }) => instance.instanceKey !== 'c'
      );

      const page = await reads.page({
        state: [InstanceState.FAILED, InstanceState.READY],
        onOlderSettings: true,
        page: 1,
        pageSize: 1,
      });

      expect(page).toMatchObject({ total: 2, pages: 2, rows: [{ instanceKey: 'a' }] });
    });

    it("reads a deployment's instances, or a node's, rather than the fleet's", async () => {
      await reads.page({ deploymentId: 3, nodeId: TEST_NODE_ID, page: 1, pageSize: 20 });
      await reads.page({ nodeId: TEST_NODE_ID, page: 1, pageSize: 20 });

      expect(mocks.instanceService.findByDeploymentId).toHaveBeenCalledWith(3);
      expect(mocks.instanceService.findByNodeId).toHaveBeenCalledWith(TEST_NODE_ID);
      expect(mocks.instanceService.findAll).not.toHaveBeenCalled();
    });

    it("keeps only the node's instances of a deployment when given both", async () => {
      mocks.instanceService.findByDeploymentId.mockResolvedValue([
        resident({ instanceKey: 'here' }),
        resident({ instanceKey: 'elsewhere', nodeId: TEST_NODE_ID + 1 }),
      ]);

      const page = await reads.page({ deploymentId: 3, nodeId: TEST_NODE_ID, page: 1, pageSize: 20 });

      expect(page).toMatchObject({ total: 1, rows: [{ instanceKey: 'here' }] });
    });
  });

  describe('instance', () => {
    it('reads one instance with the memory it holds and its timings', async () => {
      vi.useFakeTimers({ now: new Date('2026-08-20T12:00:00Z'), toFake: ['Date'] });

      mocks.instanceService.findByKey.mockResolvedValue(
        resident({ instanceState: InstanceState.READY, readyDate: new Date('2026-08-20T11:00:00Z') })
      );
      mocks.instanceService.findByDeploymentId.mockResolvedValue([resident({ instanceState: InstanceState.READY })]);
      mocks.telemetryService.getTelemetry.mockReturnValue(buildTelemetry([TEST_DEVICE_KEY], 2, 0));
      mocks.nodeStateService.getStartedDate.mockReturnValue(new Date('2026-08-20T11:59:00Z'));

      const instance = await reads.instance(TEST_INSTANCE_KEY);

      vi.useRealTimers();

      expect(instance).toMatchObject({
        instanceKey: TEST_INSTANCE_KEY,
        state: InstanceState.READY,
        nodeState: 'online',
        deploymentState: 'running',
        backend: BackendId.LLAMA_CPP,
        devices: [{ deviceKey: TEST_DEVICE_KEY, name: 'NVIDIA GeForce RTX 4090' }],
        vramUsedGiB: 2,
        residentMemoryGiB: 3,
        readyDate: '2026-08-20T11:00:00.000Z',
        uptimeSeconds: 60,
      });
    });

    it("scrubs the node's whole message of secrets, up to the 512 characters it holds", async () => {
      mocks.instanceService.findByKey.mockResolvedValue(
        resident({ message: `${'m'.repeat(300)} HF_TOKEN=${SENTINEL} ${'n'.repeat(300)}` })
      );

      const { message } = await reads.instance(TEST_INSTANCE_KEY);

      expect(message).toContain(`HF_TOKEN=${REDACTED}`);
      expect(message).not.toContain(SENTINEL);
      expect(message).toMatch(/^m{300} HF_TOKEN=<redacted> n+\.\.\.$/);
      expect(message).toHaveLength(512 + '...'.length);
    });

    it('answers no VRAM figure while the node sends no telemetry', async () => {
      mocks.instanceService.findByKey.mockResolvedValue(resident());

      expect(await reads.instance(TEST_INSTANCE_KEY)).toMatchObject({ vramUsedGiB: null, residentMemoryGiB: null });
    });

    it('refuses a key no instance has, naming where to find one', async () => {
      await expect(reads.instance(TEST_INSTANCE_KEY)).rejects.toThrow(
        new NotFoundException('No instance has this key. Find one with list_instances.')
      );
    });

    it('fails for an instance read without its parties', async () => {
      vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      mocks.instanceService.findByKey.mockResolvedValue(buildInstance());

      await expect(reads.instance(TEST_INSTANCE_KEY)).rejects.toBeInstanceOf(InternalServerErrorException);
    });
  });
});
