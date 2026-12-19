import { BackendId } from '../../backend-id';
import { BackendConfiguration } from '../../configuration';
import { ReadinessProbe } from '../../definition';
import { IInstancePins } from '../../launch';
import { IModelMetadata } from '../memory/estimate';

/** The label the agent re-adopts a running container by, rather than reading the database. */
export const INSTANCE_LABEL = 'modelfleet.instance';

/** Tells one backend's orphaned container from another's during a sweep. */
export const BACKEND_LABEL = 'modelfleet.backend';

/** An ordinal has no field here, so nothing downstream can translate one. */
export interface IContainerDevice {
  /** The vendor UUID, the same identity a GPU row and telemetry both carry. */
  deviceKey: string;
}

export interface IContainerMount {
  hostPath: string;
  containerPath: string;
  readOnly: boolean;
}

/** Everything the renderer is given to specify a container. It reads nothing beyond this and the definition. */
export interface IContainerInput {
  /** Labels the container, so the agent re-adopts it by label after a restart. */
  instanceKey: string;

  /** The name the backend reports as `model`: the deployment the gateway routes on, not the weights. */
  servedModel: string;

  model: IModelMetadata;
  weights: IHostWeights;

  /** Already resolved to this node's paths, one per model reference field the document applies. */
  companions: readonly IHostCompanion[];

  configuration: BackendConfiguration;

  /** The hardware the placement pinned. Its cards become the container's device requests. */
  pins: IInstancePins;

  /** By device key. A card the node has not read is absent. */
  gpuTotalBytes: ReadonlyMap<string, number>;

  /** Tag included. Null from a server that predates resolving it, so the renderer resolves it instead. */
  image: string | null;
}

export interface IContainerSpecification {
  /** Pulled and run as written, so it carries its tag. */
  image: string;

  /** Absent keeps the image's own. */
  entrypoint?: readonly string[];

  command: readonly string[];

  /** In the order they are set. The device variables come last. */
  environment: Readonly<Record<string, string>>;

  /** The cards a device request grants, in pin order. Empty where the backend is shown its cards by variable. */
  devices: readonly IContainerDevice[];

  mounts: readonly IContainerMount[];
  sharedMemoryBytes: number;
  labels: Readonly<Record<string, string>>;

  /** The port the backend listens on inside the container. */
  port: number;

  readiness: IContainerReadiness;
  stopGraceSeconds: number;
}

export interface IContainerReadiness {
  probe: ReadinessProbe;
  startTimeoutMs: number;
}

export function instanceLabels(backend: BackendId, instanceKey: string): Record<string, string> {
  return { [INSTANCE_LABEL]: instanceKey, [BACKEND_LABEL]: backend };
}

/** The rest of a split set, which llama.cpp finds by names it derives from the first shard's. */
export interface IShardSet {
  /** The name before the numbering, in the case it was scanned in. */
  base: string;

  /** The node's real paths of shards 2 to N, in order. */
  rest: readonly string[];
}

export interface IHostWeights {
  /** The node's real path: the first shard, or the directory where the format is one. */
  hostPath: string;

  set?: IShardSet;
}

export interface IHostCompanion {
  /** The model reference field's document key, which ties the path to the flag that writes it. */
  field: string;

  hostPath: string;
}
