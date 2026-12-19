import { BackendField } from '../../configuration';

export enum PinsRefusalReason {
  SEVERAL_DEVICES = 'severalDevices',
  CPU_BESIDE_DEVICES = 'cpuBesideDevices',
  UNDIVIDED_GPUS = 'undividedGpus',

  /** A device field names a position past the pinned cards, where the backend refuses to start. */
  UNPINNED_DEVICE = 'unpinnedDevice',

  /** A device field names a card on a CPU-only placement, whose image has none. Keeping the work in RAM needs no card. */
  DEVICE_WITHOUT_GPUS = 'deviceWithoutGpus',
}

export type DevicesRefusalReason = PinsRefusalReason.SEVERAL_DEVICES | PinsRefusalReason.CPU_BESIDE_DEVICES;

export type FieldRefusalReason =
  | PinsRefusalReason.UNDIVIDED_GPUS
  | PinsRefusalReason.UNPINNED_DEVICE
  | PinsRefusalReason.DEVICE_WITHOUT_GPUS;

export enum PlacementScope {
  EACH_NODE = 'each node',
  THIS_NODE = 'this node',
}

export class DevicesRefusal {
  constructor(readonly reason: DevicesRefusalReason) {}

  message(scope: PlacementScope): string {
    switch (this.reason) {
      case PinsRefusalReason.SEVERAL_DEVICES:
        return `This backend supports only one GPU per node. Select a single GPU on ${scope}`;

      case PinsRefusalReason.CPU_BESIDE_DEVICES:
        return `This backend cannot offload to RAM. Select either the CPU or the GPUs on ${scope}`;
    }
  }
}

export class FieldRefusal {
  constructor(
    readonly reason: FieldRefusalReason,
    readonly field: BackendField
  ) {}

  message(scope: PlacementScope): string {
    switch (this.reason) {
      case PinsRefusalReason.UNDIVIDED_GPUS:
        return `${this.field.label} must divide the number of GPUs selected on ${scope}`;

      case PinsRefusalReason.UNPINNED_DEVICE:
        return `${this.field.label} must name one of the GPUs selected on ${scope}`;

      case PinsRefusalReason.DEVICE_WITHOUT_GPUS:
        return `${this.field.label} needs GPUs selected on ${scope}. Clear it to run on the CPU alone`;
    }
  }
}

export type PinsRefusal = DevicesRefusal | FieldRefusal;
