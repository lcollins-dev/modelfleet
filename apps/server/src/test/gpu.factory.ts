import { GpuVendor, ProcessAttribution, TelemetryErrorScope, TelemetryState } from '@libs/agent-protocol';

import { Gpu } from '@/core/gpu/entities/gpu.entity';

import { INodeTelemetry } from '@/core/telemetry/telemetry.service';

import { TEST_INSTANCE_KEY } from '@/test/instance.factory';
import { TEST_NODE_ID } from '@/test/node.factory';

const GIB = 1024 ** 3;

/** Builds a GPU as a row read back from the database, holding 24 GiB. */
export const buildGpu = (deviceKey: string, overrides: Partial<Gpu> = {}): Gpu => {
  const gpu = new Gpu({
    nodeId: TEST_NODE_ID,
    deviceKey,
    vendor: GpuVendor.NVIDIA,
    name: 'NVIDIA GeForce RTX 4090',
    pciBusId: null,
    memoryTotalBytes: 24 * GIB,
    index: 0,
    lastReportedDate: new Date('2026-08-20T09:00:00Z'),
  });

  Object.assign(gpu, overrides);

  return gpu;
};

/**
 * Builds a node's telemetry: each device has 12 GiB in use and `processes` processes of 1 GiB each, all run by the
 * test instance, beside `errors` telemetry errors. Free text runs to `text`, so a test can make it long.
 */
export const buildTelemetry = (
  deviceKeys: string[],
  processes: number,
  errors: number,
  text = 'x'
): INodeTelemetry => ({
  capturedAt: '2026-08-20T12:00:00.000Z',
  telemetryState: TelemetryState.OK,
  receivedDate: new Date('2026-08-20T12:00:00Z'),
  devices: deviceKeys.map((deviceKey, index) => ({
    deviceKey,
    index,
    memoryUsedBytes: 12 * GIB,
    utilisationPercent: 87,
    temperatureC: 71,
    powerDrawWatts: 350,
    processAttribution: ProcessAttribution.EXACT,
    processes: Array.from({ length: processes }, (_unused, pid) => ({
      pid,
      usedBytes: GIB,
      name: text,
      containerId: text,
      containerName: text,
      instanceKey: TEST_INSTANCE_KEY,
    })),
  })),
  host: {
    cpuModel: text,
    cpuCount: 64,
    loadAverage1m: 3.2,
    memoryTotalBytes: 128 * GIB,
    memoryFreeBytes: 64 * GIB,
    modelDirectories: Array.from({ length: 50 }, () => ({ path: text, freeBytes: GIB, totalBytes: GIB })),
    instanceMemory: [{ instanceKey: TEST_INSTANCE_KEY, heldBytes: GIB, sharedBytes: 0, residentBytes: 3 * GIB }],
  },
  errors: Array.from({ length: errors }, () => ({
    scope: TelemetryErrorScope.METRIC,
    deviceKey: null,
    metric: 'power',
    message: text,
  })),
});
