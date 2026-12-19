import { BackendField, BackendFieldType, BackendGroup } from '../../../../configuration';
import { LlamaCppField } from '../names';

const GROUP = 'server';

const CHAT_TEMPLATE = 'chatTemplate';
const REASONING = 'reasoning';
const EMBEDDINGS = 'embeddings';

export const serverGroup: BackendGroup = {
  group: GROUP,
  label: 'Chat and endpoints',
  headings: [
    { heading: CHAT_TEMPLATE, label: 'Chat template' },
    { heading: REASONING, label: 'Reasoning', description: 'These settings take effect only with a thinking model.' },
    { heading: EMBEDDINGS, label: 'Embeddings and reranking' },
  ],
};

export const serverFields: BackendField[] = [
  {
    name: 'jinja',
    flag: '--jinja',
    offFlag: '--no-jinja',
    label: 'Jinja chat templates',
    description: "Use the model's Jinja template. Required for tool calling.",
    group: GROUP,
    heading: CHAT_TEMPLATE,
    type: BackendFieldType.BOOLEAN,
    default: true,
  },
  {
    name: 'chatTemplate',
    flag: '--chat-template',
    label: 'Chat template',
    description: "Named template to replace the model's template.",
    group: GROUP,
    heading: CHAT_TEMPLATE,
    type: BackendFieldType.TEXT,
    minLength: 1,
  },
  {
    name: 'chatTemplateKwargs',
    flag: '--chat-template-kwargs',
    label: 'Chat template arguments',
    description:
      'Arguments as JSON, such as {"reasoning_effort":"low"}. Requests can override them. Takes effect only with Jinja chat templates on.',
    group: GROUP,
    heading: CHAT_TEMPLATE,
    type: BackendFieldType.TEXT,
    minLength: 1,
  },

  {
    name: 'reasoning',
    flag: '--reasoning',
    aliases: ['-rea'],
    label: 'Reasoning',
    description: 'Auto follows the template; off disables thinking for all requests.',
    group: GROUP,
    heading: REASONING,
    type: BackendFieldType.CHOICE,
    choices: ['auto', 'on', 'off'],
  },
  {
    name: 'reasoningFormat',
    flag: '--reasoning-format',
    label: 'Reasoning format',
    description:
      'Deepseek uses reasoning_content; deepseek-legacy also keeps think tags; none keeps reasoning in content. Takes effect only with Reasoning other than off.',
    group: GROUP,
    heading: REASONING,
    type: BackendFieldType.CHOICE,
    choices: ['auto', 'none', 'deepseek', 'deepseek-legacy'],
  },
  {
    name: 'reasoningBudget',
    flag: '--reasoning-budget',
    label: 'Reasoning budget',
    description:
      'Maximum thinking tokens; 0 stops thinking, -1 allows unlimited tokens. Takes effect only with Reasoning other than off.',
    group: GROUP,
    heading: REASONING,
    type: BackendFieldType.INTEGER,
    min: -1,
  },
  {
    name: 'reasoningEffort',
    flag: '--reasoning-effort',
    label: 'Reasoning effort',
    description:
      'Effort level supported by the template. Requests can override it. Takes effect only with Jinja chat templates on.',
    group: GROUP,
    heading: REASONING,
    type: BackendFieldType.TEXT,
    minLength: 1,
  },

  {
    name: 'embeddings',
    flag: '--embeddings',
    aliases: ['--embedding'],
    label: 'Serve embeddings',
    description: 'Serve embeddings instead of chat completions.',
    group: GROUP,
    heading: EMBEDDINGS,
    type: BackendFieldType.BOOLEAN,
  },
  {
    name: LlamaCppField.RERANKING,
    flag: '--reranking',
    aliases: ['--rerank'],
    label: 'Serve reranking',
    description: 'Requires a model trained to score pairs.',
    group: GROUP,
    heading: EMBEDDINGS,
    type: BackendFieldType.BOOLEAN,
  },
  {
    name: 'pooling',
    flag: '--pooling',
    label: 'Embedding pooling',
    description:
      'Combine token embeddings into one vector. Rank is refused by the embeddings endpoint. Takes effect only with Serve embeddings or Serve reranking on.',
    group: GROUP,
    heading: EMBEDDINGS,
    type: BackendFieldType.CHOICE,
    choices: ['none', 'mean', 'cls', 'last', 'rank'],
  },
];
