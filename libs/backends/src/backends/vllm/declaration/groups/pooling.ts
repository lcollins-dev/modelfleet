import { BackendField, BackendFieldType, BackendGroup } from '../../../../configuration';

const GROUP = 'pooling';

export const poolingGroup: BackendGroup = { group: GROUP, label: 'Embeddings' };

export const poolingFields: BackendField[] = [
  {
    name: 'convert',
    flag: '--convert',
    label: 'Convert to',
    description:
      'Adapt the model for embeddings or classification. Takes effect only with a model served for embeddings.',
    group: GROUP,
    type: BackendFieldType.CHOICE,
    choices: ['auto', 'none', 'embed', 'classify'],
  },
  {
    name: 'poolerConfig',
    flag: '--pooler-config',
    label: 'Pooler config',
    description:
      'Pooling and long-input options as JSON, such as {"pooling_type": "MEAN", "enable_chunked_processing": true, "max_embed_len": 32768}. Takes effect only with a model served for embeddings.',
    group: GROUP,
    type: BackendFieldType.TEXT,
    minLength: 1,
  },
];
