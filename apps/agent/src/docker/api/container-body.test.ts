import { describe, expect, it } from 'vitest';

import { BackendId, ProbeMethod } from '@libs/backends';
import { BACKEND_LABEL, IContainerSpecification, INSTANCE_LABEL } from '@libs/backends/runtime';

import { containerCreateBody, IContainerBodyInput } from '@/docker/api/container-body';
import { TEST_DEVICE_KEY, TEST_INSTANCE_KEY } from '@/test/instance.factory';

const PORT_KEY = '8080/tcp';
const NETWORK = 'modelfleet-instances';
const SUPERVISION_LABEL = 'modelfleet.test';

const specification = (overrides: Partial<IContainerSpecification> = {}): IContainerSpecification => ({
  image: 'ghcr.io/ggml-org/llama.cpp:server-cuda',
  command: ['--model', '/models/model.gguf'],
  environment: { LLAMA_LOG: 'debug' },
  devices: [{ deviceKey: TEST_DEVICE_KEY }],
  mounts: [{ hostPath: '/srv/models/model.gguf', containerPath: '/models/model.gguf', readOnly: true }],
  sharedMemoryBytes: 1024 * 1024 * 1024,
  labels: { [INSTANCE_LABEL]: TEST_INSTANCE_KEY, [BACKEND_LABEL]: BackendId.LLAMA_CPP },
  port: 8080,
  readiness: { probe: { method: ProbeMethod.GET, path: '/health', passStatuses: [200] }, startTimeoutMs: 600_000 },
  stopGraceSeconds: 30,
  ...overrides,
});

const input = (overrides: Partial<IContainerBodyInput> = {}): IContainerBodyInput => ({
  instanceKey: TEST_INSTANCE_KEY,
  specification: specification(),
  labels: { [SUPERVISION_LABEL]: 'agent' },
  network: NETWORK,
  ...overrides,
});

describe('containerCreateBody', () => {
  it('names the container after the instance, so a leftover one is found by name as well as by label', () => {
    expect(containerCreateBody(input()).name).toBe(`modelfleet-${TEST_INSTANCE_KEY}`);
  });

  it('carries the specification through unchanged', () => {
    const body = containerCreateBody(input());

    expect(body.Image).toBe('ghcr.io/ggml-org/llama.cpp:server-cuda');
    expect(body.Cmd).toEqual(['--model', '/models/model.gguf']);
    expect(body.Env).toEqual(['LLAMA_LOG=debug']);
  });

  it("keeps the image's entrypoint unless the specification replaces it", () => {
    expect(containerCreateBody(input())).not.toHaveProperty('Entrypoint');
    expect(containerCreateBody(input({ specification: specification({ entrypoint: ['/serve'] }) })).Entrypoint).toEqual(
      ['/serve']
    );
  });

  it('mounts the weights read only', () => {
    expect(containerCreateBody(input()).HostConfig?.Binds).toEqual(['/srv/models/model.gguf:/models/model.gguf:ro']);
  });

  it('requests the pinned devices by UUID, so no ordinal is translated anywhere', () => {
    expect(containerCreateBody(input()).HostConfig?.DeviceRequests).toEqual([
      { Driver: 'nvidia', DeviceIDs: [TEST_DEVICE_KEY], Capabilities: [['gpu']] },
    ]);
  });

  it('sets the variables in the order the specification lists them', () => {
    const environment = { LLAMA_LOG: 'debug', CUDA_VISIBLE_DEVICES: 'GPU-cccc,GPU-aaaa' };

    expect(containerCreateBody(input({ specification: specification({ environment }) })).Env).toEqual([
      'LLAMA_LOG=debug',
      'CUDA_VISIBLE_DEVICES=GPU-cccc,GPU-aaaa',
    ]);
  });

  it('makes no device request where the specification grants no card', () => {
    const body = containerCreateBody(input({ specification: specification({ devices: [] }) }));

    expect(body.HostConfig?.DeviceRequests).toBeUndefined();
  });

  it('publishes nothing on the host, so a backend is reachable only from the agent network', () => {
    const body = containerCreateBody(input());

    expect(body.ExposedPorts).toEqual({ [PORT_KEY]: {} });
    expect(body.HostConfig?.PortBindings).toBeUndefined();
    expect(body.HostConfig?.NetworkMode).toBe(NETWORK);
    expect(body.NetworkingConfig?.EndpointsConfig).toEqual({ [NETWORK]: {} });
  });

  it("carries the adapter's own labels and the agent's alongside them", () => {
    const labels = containerCreateBody(input()).Labels ?? {};

    expect(labels[INSTANCE_LABEL]).toBe(TEST_INSTANCE_KEY);
    expect(labels[BACKEND_LABEL]).toBe(BackendId.LLAMA_CPP);
    expect(labels[SUPERVISION_LABEL]).toBe('agent');
  });

  it("sizes shared memory to what the specification gives, over Docker's default", () => {
    const body = containerCreateBody(input({ specification: specification({ sharedMemoryBytes: 2048 }) }));

    expect(body.HostConfig?.ShmSize).toBe(2048);
  });

  it('carries no restart policy and does not remove itself, so a backend that died can be asked why', () => {
    const body = containerCreateBody(input());

    expect(body.HostConfig?.RestartPolicy).toEqual({ Name: 'no' });
    expect(body.HostConfig?.AutoRemove).toBe(false);
  });
});
