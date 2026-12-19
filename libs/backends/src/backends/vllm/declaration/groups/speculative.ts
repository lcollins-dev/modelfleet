import { BackendField, BackendFieldType, BackendGroup } from '../../../../configuration';
import { ModelType } from '../../../../model';

const GROUP = 'speculative';

export const speculativeGroup: BackendGroup = { group: GROUP, label: 'Speculative decoding' };

export const speculativeFields: BackendField[] = [
  {
    name: 'speculativeModel',
    flag: '--spec-model',
    label: 'Draft model',
    description:
      'A smaller safetensors model from the same family, or a matching Eagle or Eagle3 head. Every node this deployment runs on must have it.',
    group: GROUP,
    type: BackendFieldType.MODEL_REFERENCE,
    modelType: ModelType.MODEL,
  },
  {
    name: 'speculativeMethod',
    flag: '--spec-method',
    label: 'Speculative method',
    description:
      'Drafting method. Eagle3 takes effect only with a Draft model chosen. Repeating the method, model or token count in extra flags prevents launch.',
    group: GROUP,
    type: BackendFieldType.CHOICE,
    choices: ['mtp', 'ngram', 'ngram_gpu', 'suffix', 'eagle3'],
  },
  {
    name: 'speculativeTokens',
    flag: '--spec-tokens',
    label: 'Draft tokens',
    description:
      'Tokens drafted per step. More tokens leave less memory for cache. Takes effect only with a Speculative method or a Draft model set.',
    group: GROUP,
    type: BackendFieldType.INTEGER,
    min: 1,
  },
];
