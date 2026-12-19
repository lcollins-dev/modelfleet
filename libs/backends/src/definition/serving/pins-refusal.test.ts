import { describe, expect, it } from 'vitest';

import { BackendField, BackendFieldType } from '../../configuration';
import {
  DevicesRefusal,
  DevicesRefusalReason,
  FieldRefusal,
  FieldRefusalReason,
  PinsRefusalReason,
  PlacementScope,
} from './pins-refusal';

const FIELD: BackendField = {
  name: 'pipelineParallelSize',
  label: 'Pipeline parallel size',
  description: 'Stages the model is split into.',
  group: 'parallelism',
  type: BackendFieldType.INTEGER,
};

describe('DevicesRefusal', () => {
  it.each<[DevicesRefusalReason, string]>([
    [
      PinsRefusalReason.SEVERAL_DEVICES,
      'This backend supports only one GPU per node. Select a single GPU on each node',
    ],
    [
      PinsRefusalReason.CPU_BESIDE_DEVICES,
      'This backend cannot offload to RAM. Select either the CPU or the GPUs on each node',
    ],
  ])('words %s', (reason, message) => {
    expect(new DevicesRefusal(reason).message(PlacementScope.EACH_NODE)).toBe(message);
  });

  it('names the node it speaks of', () => {
    expect(new DevicesRefusal(PinsRefusalReason.SEVERAL_DEVICES).message(PlacementScope.THIS_NODE)).toBe(
      'This backend supports only one GPU per node. Select a single GPU on this node'
    );
  });
});

describe('FieldRefusal', () => {
  it.each<[FieldRefusalReason, string]>([
    [PinsRefusalReason.UNDIVIDED_GPUS, 'Pipeline parallel size must divide the number of GPUs selected on this node'],
    [PinsRefusalReason.UNPINNED_DEVICE, 'Pipeline parallel size must name one of the GPUs selected on this node'],
    [
      PinsRefusalReason.DEVICE_WITHOUT_GPUS,
      'Pipeline parallel size needs GPUs selected on this node. Clear it to run on the CPU alone',
    ],
  ])('words %s by the field label', (reason, message) => {
    expect(new FieldRefusal(reason, FIELD).message(PlacementScope.THIS_NODE)).toBe(message);
  });
});
