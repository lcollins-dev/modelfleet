import {
  BackendConfiguration,
  BackendField,
  DEVICE_KIND,
  IMAGE_FIELD,
  configuredText,
  servesFormat,
} from '../../configuration';
import { IInstancePins, LaunchMode, launchModeOf } from '../../launch';
import { ModelFormat, ModelTask, ProjectorModality } from '../../model';
import { BackendDefinition } from '../definition';
import { GPUS_PER_TARGET, SETTING_TARGET } from '../launch/field-targets';
import { imageVariantOf } from '../launch/image';
import { ArgumentGroup, placeholdersIn } from '../launch/template';
import { unlistedStages } from '../vram';
import { BackendOperation, OperationDefinition } from './operation';
import { DevicesRefusal, DevicesRefusalReason, FieldRefusal, PinsRefusal, PinsRefusalReason } from './pins-refusal';

export enum ModelRefusal {
  FORMAT_NOT_SERVED = 'formatNotServed',
  STAGES_UNLISTED = 'stagesUnlisted',
  TASKS_NOT_SERVED = 'tasksNotServed',
  TASKS_APART = 'tasksApart',
}

export interface IAdmittedModel {
  format: ModelFormat;
  architecture: string | null;

  /** Empty means unknown, which the backend serves whatever it is. */
  tasks: readonly ModelTask[];
}

const TASK_ADMITS: Readonly<Record<ModelTask, readonly BackendOperation[]>> = {
  [ModelTask.CHAT]: [BackendOperation.CHAT_COMPLETIONS, BackendOperation.RESPONSES],
  [ModelTask.EMBEDDING]: [BackendOperation.EMBEDDINGS],
  [ModelTask.RERANK]: [BackendOperation.RERANK],
  [ModelTask.TRANSCRIPTION]: [BackendOperation.TRANSCRIPTION, BackendOperation.TRANSLATION],
  [ModelTask.SPEECH]: [BackendOperation.SPEECH],
};

const PROJECTOR_TASKS: Readonly<Record<ProjectorModality, readonly ModelTask[]>> = {
  [ProjectorModality.VISION]: [],
  [ProjectorModality.AUDIO]: [ModelTask.TRANSCRIPTION],
  [ProjectorModality.SPEECH]: [ModelTask.SPEECH],
};

/** A projector can add a task, or be the one an operation needs, and a setting can be one an operation needs. */
export interface IAdmittedDeployment {
  projectors: readonly ProjectorModality[];
  configuration: BackendConfiguration;
}

const BARE_DEPLOYMENT: IAdmittedDeployment = { projectors: [], configuration: {} };

export function modelRefusals(
  definition: BackendDefinition,
  model: IAdmittedModel,
  deployment: IAdmittedDeployment = BARE_DEPLOYMENT
): ModelRefusal[] {
  const refusals: ModelRefusal[] = [];

  if (!servesFormat(definition.declaration, model.format)) {
    refusals.push(ModelRefusal.FORMAT_NOT_SERVED);
  }

  if (unlistedStages(definition.vram, model.architecture)) {
    refusals.push(ModelRefusal.STAGES_UNLISTED);
  }

  if (!servesAnyOperation(definition, model.tasks, deployment)) {
    refusals.push(ModelRefusal.TASKS_NOT_SERVED);
  }

  if (taskArgv(definition, model.tasks) === null) {
    refusals.push(ModelRefusal.TASKS_APART);
  }

  return refusals;
}

/** Null where two of the model's tasks name different groups, which no one launch can pass together. */
export function taskArgv(definition: BackendDefinition, tasks: readonly ModelTask[]): readonly ArgumentGroup[] | null {
  const named = tasks.flatMap(task => {
    const groups = definition.taskArgv[task];

    return groups === undefined ? [] : [groups];
  });

  const distinct = new Map(named.map(groups => [JSON.stringify(groups), groups]));

  if (distinct.size > 1) {
    return null;
  }

  return [...distinct.values()][0] ?? [];
}

export function servesOperation(
  definition: BackendDefinition,
  tasks: readonly ModelTask[],
  operation: BackendOperation,
  deployment: IAdmittedDeployment
): boolean {
  const capability = definition.operations[operation];

  return (
    capability !== undefined &&
    settingAdmits(definition, capability, deployment.configuration) &&
    projectorAdmits(capability, deployment.projectors) &&
    tasksAdmit(tasks, operation, deployment.projectors)
  );
}

function servesAnyOperation(
  definition: BackendDefinition,
  tasks: readonly ModelTask[],
  deployment: IAdmittedDeployment
): boolean {
  return Object.values(BackendOperation).some(operation => servesOperation(definition, tasks, operation, deployment));
}

export class PlacementAdmission {
  constructor(private readonly definition: BackendDefinition) {}

  /** Takes the effective configuration, since a field the launch divides the cards by may come from the preset. */
  refusal(pins: IInstancePins, configuration: BackendConfiguration): PinsRefusal | null {
    const reason = this.pinsReason(pins);

    if (reason !== null) {
      return new DevicesRefusal(reason);
    }

    const field = this.undividedGpusField(configuration, pins);

    if (field !== null) {
      return new FieldRefusal(PinsRefusalReason.UNDIVIDED_GPUS, field);
    }

    return this.deviceRefusal(configuration, pins);
  }

  pinsRefusal(pins: IInstancePins): PinsRefusal | null {
    const reason = this.pinsReason(pins);

    return reason === null ? null : new DevicesRefusal(reason);
  }

  private pinsReason(pins: IInstancePins): DevicesRefusalReason | null {
    const container = this.definition.container;

    if (pins.gpus.length > 1 && !container.multiDevice) {
      return PinsRefusalReason.SEVERAL_DEVICES;
    }

    return launchModeOf(pins) === LaunchMode.CPU_OFFLOAD && !container.cpuOffload
      ? PinsRefusalReason.CPU_BESIDE_DEVICES
      : null;
  }

  private deviceRefusal(configuration: BackendConfiguration, pins: IInstancePins): PinsRefusal | null {
    const count = pins.gpus.length;

    for (const field of this.definition.declaration.fields) {
      const position = DEVICE_KIND.cardPosition(field, configuration);

      if (position === undefined) {
        continue;
      }

      if (count === 0) {
        return new FieldRefusal(PinsRefusalReason.DEVICE_WITHOUT_GPUS, field);
      }

      if (position >= count) {
        return new FieldRefusal(PinsRefusalReason.UNPINNED_DEVICE, field);
      }
    }

    return null;
  }

  private undividedGpusField(configuration: BackendConfiguration, pins: IInstancePins): BackendField | null {
    if (pins.gpus.length === 0) {
      return null;
    }

    const groups = [
      ...this.definition.argv,
      ...Object.values(this.definition.launchModeArgv).flat(),
      ...Object.values(this.definition.taskArgv).flat(),
    ];
    const elements = [...groups.flat(), ...Object.values(this.definition.environment)];

    return GPUS_PER_TARGET.undividedField(
      this.definition.declaration,
      elements.flatMap(placeholdersIn),
      configuration,
      pins.gpus.length
    );
  }
}

export function tasksAdmit(
  tasks: readonly ModelTask[],
  operation: BackendOperation,
  projectors: readonly ProjectorModality[] = []
): boolean {
  if (tasks.length === 0) {
    return true;
  }

  const held = [...tasks, ...projectors.flatMap(modality => PROJECTOR_TASKS[modality])];

  return held.some(task => TASK_ADMITS[task].includes(operation));
}

export function projectorAdmits(operation: OperationDefinition, projectors: readonly ProjectorModality[]): boolean {
  return operation.projector === undefined || projectors.includes(operation.projector);
}

export function settingAdmits(
  definition: BackendDefinition,
  operation: OperationDefinition,
  configuration: BackendConfiguration
): boolean {
  return (
    operation.setting === undefined || SETTING_TARGET.admits(definition.declaration, configuration, operation.setting)
  );
}

export function resolveImage(
  definition: BackendDefinition,
  configuration: BackendConfiguration,
  pins: IInstancePins
): string | null {
  const configured = configuredText(definition.declaration, configuration, IMAGE_FIELD);

  if (configured !== undefined && configured.length > 0) {
    return configured;
  }

  return definition.images[imageVariantOf(pins)] ?? null;
}
