import { FleetKey } from '@libs/backends';
import type {
  ConfigurationDocument,
  ConfigurationValue,
  FleetPlacement,
  GpuTelemetryDto,
  IPinnedGpu,
  NodeState,
  PlacementNodeDto,
} from '@libs/dto';
import { pinnedGpu, placementNodeId } from '@libs/dto';

const PLACEMENT_GPUS_KEY: keyof FleetPlacement = 'gpus';
const PLACEMENT_NODE_IDS_KEY: keyof FleetPlacement = 'nodeIds';

export const NO_PLACEMENT_LABEL = 'None';

/** Both lists are empty where the document names no placement, which a deployment must take from its preset. */
export interface IPlacementSelection {
  gpus: IPinnedGpu[];
  nodeIds: number[];
}

export interface IPinRules {
  multiDevice: boolean;
  cpuOffload: boolean;

  /** False where a start on a node's CPU would find no image to run, so it is refused before it begins. */
  cpu: boolean;
}

export const ANY_PINS: IPinRules = { multiDevice: true, cpuOffload: true, cpu: true };

export interface IPinnableNode {
  id: number;
  name: string;
  state: NodeState;
  devices: GpuTelemetryDto[];
  headroomBytes: number;
}

export const readPlacement = (configuration: ConfigurationDocument): IPlacementSelection => {
  const placement = configuration[FleetKey.PLACEMENT];

  if (!isConfigurationObject(placement)) {
    return { gpus: [], nodeIds: [] };
  }

  const gpus = placement[PLACEMENT_GPUS_KEY];
  const nodeIds = placement[PLACEMENT_NODE_IDS_KEY];

  return {
    gpus: Array.isArray(gpus) ? gpus.flatMap(gpu => pinnedGpu.safeParse(gpu).data ?? []) : [],
    nodeIds: Array.isArray(nodeIds) ? nodeIds.flatMap(nodeId => placementNodeId.safeParse(nodeId).data ?? []) : [],
  };
};

/**
 * Keeps the placement keys the picker does not model, and removes `placement` once it names no node, since a placement
 * naming none is refused and leaving the key out is what lets the preset's stand.
 */
export const writePlacement = (
  configuration: ConfigurationDocument,
  selection: IPlacementSelection
): ConfigurationValue | undefined => {
  if (!isPlaced(selection)) {
    return undefined;
  }

  const placement = configuration[FleetKey.PLACEMENT];
  const existing = isConfigurationObject(placement) ? placement : {};

  const kept: Record<string, ConfigurationValue> = Object.fromEntries(
    Object.entries(existing).filter(([key]) => key !== PLACEMENT_GPUS_KEY && key !== PLACEMENT_NODE_IDS_KEY)
  );

  if (selection.gpus.length > 0) {
    kept[PLACEMENT_GPUS_KEY] = selection.gpus.map(gpu => ({ nodeId: gpu.nodeId, deviceKey: gpu.deviceKey }));
  }

  if (selection.nodeIds.length > 0) {
    kept[PLACEMENT_NODE_IDS_KEY] = [...selection.nodeIds];
  }

  return kept;
};

export const isPlaced = (selection: IPlacementSelection): boolean =>
  selection.gpus.length > 0 || selection.nodeIds.length > 0;

export const isCpuPinned = (selection: IPlacementSelection, nodeId: number): boolean =>
  selection.nodeIds.includes(nodeId);

export const isDevicePinned = (selection: IPlacementSelection, nodeId: number, deviceKey: string): boolean =>
  selection.gpus.some(gpu => gpu.nodeId === nodeId && gpu.deviceKey === deviceKey);

export const isAnythingPinnedOn = (selection: IPlacementSelection, nodeId: number): boolean =>
  isCpuPinned(selection, nodeId) || selection.gpus.some(gpu => gpu.nodeId === nodeId);

/** The node checkbox covers that node's GPUs, so its state reads them alone and never the CPU beside them. */
export const isNodePinned = (selection: IPlacementSelection, nodeId: number, deviceKeys: string[]): boolean =>
  deviceKeys.length === 0
    ? isCpuPinned(selection, nodeId)
    : deviceKeys.every(deviceKey => isDevicePinned(selection, nodeId, deviceKey));

/**
 * False where ticking the node would pin what the backend refuses: more GPUs than one instance takes, or, on a node
 * with no GPU, a CPU it has no image for.
 */
export const canPinWholeNode = (deviceKeys: string[], rules: IPinRules): boolean =>
  deviceKeys.length === 0 ? rules.cpu : rules.multiDevice || deviceKeys.length === 1;

export const isNodePartlyPinned = (selection: IPlacementSelection, nodeId: number, deviceKeys: string[]): boolean =>
  !isNodePinned(selection, nodeId, deviceKeys) &&
  deviceKeys.some(deviceKey => isDevicePinned(selection, nodeId, deviceKey));

/** Everything ticked on one node, so a collapsed row still shows what an instance on it would take. */
export const describePins = (selection: IPlacementSelection, nodeId: number, deviceKeys: string[]): string => {
  const cards = deviceKeys.filter(deviceKey => isDevicePinned(selection, nodeId, deviceKey)).length;
  const pinned = [
    ...(isCpuPinned(selection, nodeId) ? ['CPU'] : []),
    ...(cards > 0 ? [cards === 1 ? '1 GPU' : `${cards} GPUs`] : []),
  ];

  return pinned.join(' and ');
};

/**
 * One line per pinned node, naming its GPUs as the placement picker does. A node or device `nodes` does not carry
 * reads by its id or key.
 */
export const describePlacement = (value: ConfigurationValue, nodes: PlacementNodeDto[]): string => {
  const selection = readPlacement({ [FleetKey.PLACEMENT]: value });

  if (!isPlaced(selection)) {
    return NO_PLACEMENT_LABEL;
  }

  const nodeIds = [...new Set([...selection.nodeIds, ...selection.gpus.map(gpu => gpu.nodeId)])];

  return nodeIds
    .map(nodeId => {
      const node = nodes.find(candidate => candidate.nodeId === nodeId);
      const gpus = selection.gpus
        .filter(gpu => gpu.nodeId === nodeId)
        .map(gpu => node?.devices.find(device => device.deviceKey === gpu.deviceKey)?.name ?? gpu.deviceKey);
      const pinned = [...(isCpuPinned(selection, nodeId) ? ['CPU'] : []), ...gpus];

      return `${node?.nodeName ?? `Node ${nodeId}`}: ${pinned.join(', ')}`;
    })
    .join('\n');
};

export const toggleCpuPin = (
  selection: IPlacementSelection,
  nodeId: number,
  checked: boolean,
  rules: IPinRules = ANY_PINS
): IPlacementSelection => {
  const without = selection.nodeIds.filter(id => id !== nodeId);
  const gpus = checked && !rules.cpuOffload ? selection.gpus.filter(gpu => gpu.nodeId !== nodeId) : selection.gpus;

  return { gpus, nodeIds: checked ? [...without, nodeId] : without };
};

export const toggleDevicePin = (
  selection: IPlacementSelection,
  nodeId: number,
  deviceKey: string,
  rules: IPinRules = ANY_PINS
): IPlacementSelection => {
  if (isDevicePinned(selection, nodeId, deviceKey)) {
    return {
      gpus: selection.gpus.filter(gpu => gpu.nodeId !== nodeId || gpu.deviceKey !== deviceKey),
      nodeIds: selection.nodeIds,
    };
  }

  const kept = rules.multiDevice ? selection.gpus : selection.gpus.filter(gpu => gpu.nodeId !== nodeId);

  return { gpus: [...kept, { nodeId, deviceKey }], nodeIds: withoutCpuUnlessOffload(selection, nodeId, rules) };
};

export const toggleNodePin = (
  selection: IPlacementSelection,
  nodeId: number,
  deviceKeys: string[],
  checked: boolean,
  rules: IPinRules = ANY_PINS
): IPlacementSelection => {
  if (checked && !canPinWholeNode(deviceKeys, rules)) {
    return selection;
  }

  if (deviceKeys.length === 0) {
    return toggleCpuPin(selection, nodeId, checked, rules);
  }

  const others = selection.gpus.filter(gpu => gpu.nodeId !== nodeId);

  if (!checked) {
    return { gpus: others, nodeIds: selection.nodeIds };
  }

  const own = deviceKeys.map(deviceKey => ({ nodeId, deviceKey }));

  return { gpus: [...others, ...own], nodeIds: withoutCpuUnlessOffload(selection, nodeId, rules) };
};

const withoutCpuUnlessOffload = (selection: IPlacementSelection, nodeId: number, rules: IPinRules): number[] =>
  rules.cpuOffload ? selection.nodeIds : selection.nodeIds.filter(id => id !== nodeId);

const isConfigurationObject = (value: ConfigurationValue | undefined): value is Record<string, ConfigurationValue> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
