import { ModelType } from '@libs/agent-protocol';
import {
  BackendId,
  definitionFor,
  IAdmittedDeployment,
  MODEL_FORMAT_LABELS,
  ModelRefusal,
  modelRefusals,
  unlistedStagesMessage,
} from '@libs/backends';

import { Model } from './entities/model.entity';

const NOT_A_MODEL_MESSAGES: Record<Exclude<ModelType, ModelType.MODEL>, string> = {
  [ModelType.PROJECTOR]: 'A multimodal projector runs alongside a model. It cannot be deployed on its own',
  [ModelType.LORA]: 'A LoRA adapter runs alongside the model it adapts. It cannot be deployed on its own',
  [ModelType.CONTROL_VECTOR]: 'A control vector runs alongside a model. It cannot be deployed on its own',
  [ModelType.DRAFT]: 'A draft model drafts tokens for another model. It cannot be deployed on its own',
};

export const deploymentProblem = (model: Model, backend: BackendId, deployment: IAdmittedDeployment): string | null => {
  if (model.type !== ModelType.MODEL) {
    return NOT_A_MODEL_MESSAGES[model.type];
  }

  const definition = definitionFor(backend);
  const refusal = modelRefusals(definition, model, deployment).at(0);
  const tasks = new Intl.ListFormat('en').format(model.tasks);

  switch (refusal) {
    case undefined:
      return null;

    case ModelRefusal.FORMAT_NOT_SERVED: {
      const served = definition.declaration.formats.map(format => MODEL_FORMAT_LABELS[format]).join(' or ');

      return `${model.label} uses ${MODEL_FORMAT_LABELS[model.format]} format. ${backend} only supports ${served}`;
    }

    case ModelRefusal.STAGES_UNLISTED:
      return `${model.label} ${unlistedStagesMessage(backend, model.architecture)}`;

    case ModelRefusal.TASKS_NOT_SERVED:
      return `${model.label} has the ${tasks} ${model.tasks.length === 1 ? 'task' : 'tasks'}, which this ${backend} deployment cannot serve`;

    case ModelRefusal.TASKS_APART:
      return `${model.label} has the ${tasks} tasks. One ${backend} deployment serves only one of them`;
  }
};
