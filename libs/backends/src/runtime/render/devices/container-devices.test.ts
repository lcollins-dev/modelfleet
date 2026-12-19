import { describe, expect, it } from 'vitest';

import { llamaCppDefinition } from '../../../backends/llama-cpp/definition';
import { vllmDefinition } from '../../../backends/vllm/definition';
import { BackendDefinition, DevicePresentation } from '../../../definition';
import { ContainerDevices } from './container-devices';

const GPUS = ['GPU-bbbbbbbb-0000-0000-0000-000000000000', 'GPU-aaaaaaaa-0000-0000-0000-000000000000'];

const ON_GPUS = { cpu: false, gpus: GPUS };

const CPU_ONLY = { cpu: true, gpus: [] };

const presentedByVariable: BackendDefinition = {
  ...vllmDefinition,
  container: { ...vllmDefinition.container, devicePresentation: DevicePresentation.ENVIRONMENT },
};

describe('ContainerDevices', () => {
  it('requests the pinned cards in pin order, and lists them in that order for a backend that orders by pin', () => {
    const devices = new ContainerDevices(llamaCppDefinition, ON_GPUS);

    expect(devices.requested()).toEqual(GPUS.map(deviceKey => ({ deviceKey })));
    expect(devices.variables()).toEqual([['CUDA_VISIBLE_DEVICES', GPUS.join(',')]]);
  });

  it('sets no order variable for a backend that does not ask for one, or with no card pinned', () => {
    expect(new ContainerDevices(vllmDefinition, ON_GPUS).variables()).toEqual([]);
    expect(new ContainerDevices(llamaCppDefinition, CPU_ONLY).variables()).toEqual([]);
    expect(new ContainerDevices(llamaCppDefinition, CPU_ONLY).requested()).toEqual([]);
  });

  it('shows the cards by variable alone where the definition presents them that way', () => {
    const devices = new ContainerDevices(presentedByVariable, ON_GPUS);

    expect(devices.requested()).toEqual([]);
    expect(devices.variables()).toEqual([['NVIDIA_VISIBLE_DEVICES', GPUS.join(',')]]);
  });

  it('sets the visible devices empty on the CPU alone, rather than leaving every card visible', () => {
    expect(new ContainerDevices(presentedByVariable, CPU_ONLY).variables()).toEqual([['NVIDIA_VISIBLE_DEVICES', '']]);
  });

  it('names each pinned card as the image does, in pin order, and none on the CPU alone or where it names none', () => {
    expect(new ContainerDevices(llamaCppDefinition, ON_GPUS).names()).toEqual(['CUDA0', 'CUDA1']);
    expect(new ContainerDevices(llamaCppDefinition, CPU_ONLY).names()).toEqual([]);
    expect(new ContainerDevices(vllmDefinition, ON_GPUS).names()).toEqual([]);
  });
});
