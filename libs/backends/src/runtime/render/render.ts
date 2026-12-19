import { IFieldBinding } from '../../configuration';
import {
  ArgumentGroup,
  BackendDefinition,
  Placeholder,
  fillPlaceholders,
  imageVariantOf,
  PLACEHOLDER_TARGETS,
  resolveImage,
  startTimeoutSeconds,
  taskArgv,
} from '../../definition';
import { launchModeOf } from '../../launch';
import { LaunchBinding, declaredArguments } from './command/arguments';
import { stageSharesArguments } from './command/stages';
import { ContainerDevices } from './devices/container-devices';
import { ContainerEnvironment } from './environment/container-environment';
import { ModelMounts } from './mounts/model-mounts';
import { IContainerInput, IContainerSpecification, instanceLabels } from './specification';

type PlaceholderValues = (name: string) => string | undefined;

/**
 * Arguments come out as `argv`, the stage shares, the launch mode's groups, the model's tasks' groups, then the declared
 * fields and `extraFlags`.
 */
export function renderContainer(definition: BackendDefinition, input: IContainerInput): IContainerSpecification {
  const mounts = new ModelMounts(definition, input.weights, input.companions);
  const devices = new ContainerDevices(definition, input.pins);
  const binding = new LaunchBinding(mounts.companionPaths(), devices.names());
  const valueOf = (name: string): string | undefined => placeholderValue(definition, input, mounts, binding, name);
  const launchModeGroups = definition.launchModeArgv[launchModeOf(input.pins)] ?? [];

  // Tasks that disagree pass neither set. A save and a start refuse them, so only an edit made since gets here.
  const taskGroups = taskArgv(definition, input.model.tasks ?? []) ?? [];

  return {
    image: imageOf(definition, input),
    ...(definition.entrypoint === undefined ? {} : { entrypoint: definition.entrypoint }),
    command: [
      ...renderGroups(definition.argv, valueOf),
      ...stageSharesArguments(definition, input),
      ...renderGroups(launchModeGroups, valueOf),
      ...renderGroups(taskGroups, valueOf),
      ...declaredArguments(definition.declaration, input.configuration, binding),
    ],
    environment: new ContainerEnvironment(definition, input.configuration, binding, devices).variables(valueOf),
    devices: devices.requested(),
    mounts: mounts.mounts(),
    sharedMemoryBytes: definition.container.sharedMemoryBytes,
    labels: instanceLabels(definition.id, input.instanceKey),
    port: definition.port,
    readiness: {
      probe: definition.readiness.probe,
      startTimeoutMs: startTimeoutSeconds(definition.declaration, input.configuration) * 1000,
    },
    stopGraceSeconds: definition.container.stopGraceSeconds,
  };
}

/** A server that predates resolving the image sends none, so the renderer resolves it the same way. */
function imageOf(definition: BackendDefinition, input: IContainerInput): string {
  const image = input.image ?? resolveImage(definition, input.configuration, input.pins);

  if (image === null) {
    throw new Error(
      `The ${definition.id} backend has no ${imageVariantOf(input.pins)} image, and the server named none`
    );
  }

  return image;
}

function renderGroups(groups: readonly ArgumentGroup[], valueOf: PlaceholderValues): string[] {
  return groups.flatMap(group => {
    const filled = group.map(element => fillPlaceholders(element, valueOf));

    return filled.every(element => element !== undefined) ? filled : [];
  });
}

function placeholderValue(
  definition: BackendDefinition,
  input: IContainerInput,
  mounts: ModelMounts,
  binding: IFieldBinding,
  name: string
): string | undefined {
  const gpus = input.pins.gpus;

  switch (name) {
    case Placeholder.MODEL_PATH:
      return mounts.modelPath();

    case Placeholder.SERVED_MODEL:
      return input.servedModel;

    case Placeholder.PORT:
      return String(definition.port);

    case Placeholder.GPU_COUNT:
      return gpus.length === 0 ? undefined : String(gpus.length);

    case Placeholder.GPU_IDS:
      return gpus.length === 0 ? undefined : gpus.join(',');
  }

  const target = PLACEHOLDER_TARGETS.find(name);
  const field = target?.field(definition.declaration, name);

  return target === undefined || field === undefined
    ? undefined
    : target.value(field, { configuration: input.configuration, binding, gpuCount: gpus.length });
}
