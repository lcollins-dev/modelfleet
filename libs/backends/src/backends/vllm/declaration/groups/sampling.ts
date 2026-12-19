import { BackendField, BackendFieldType, BackendGroup } from '../../../../configuration';

const MAX_SEED = 2 ** 32 - 1;

const GROUP = 'sampling';

export const samplingGroup: BackendGroup = { group: GROUP, label: 'Sampling' };

export const samplingFields: BackendField[] = [
  {
    name: 'generationConfig',
    flag: '--generation-config',
    label: 'Sampling defaults',
    description:
      "Auto reads sampling defaults and answer length limits from the model's generation_config.json; vllm ignores it. Requests can override them.",
    group: GROUP,
    type: BackendFieldType.CHOICE,
    choices: ['auto', 'vllm'],
  },
  {
    name: 'overrideGenerationConfig',
    flag: '--override-generation-config',
    label: 'Sampling overrides',
    description:
      'Sampling defaults as JSON, such as {"temperature": 0.6, "max_new_tokens": 4096}. Overrides the model defaults; requests can override these.',
    group: GROUP,
    type: BackendFieldType.TEXT,
    minLength: 1,
  },
  {
    name: 'seed',
    flag: '--seed',
    label: 'Seed',
    description: 'Seed for random sampling.',
    group: GROUP,
    type: BackendFieldType.INTEGER,
    min: 0,
    max: MAX_SEED,
  },
  {
    name: 'maxLogprobs',
    flag: '--max-logprobs',
    label: 'Maximum logprobs',
    description:
      'Maximum log probabilities per token; higher requests are refused. -1 allows the whole vocabulary and can use more RAM.',
    group: GROUP,
    type: BackendFieldType.INTEGER,
    min: -1,
  },
];
