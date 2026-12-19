import { BackendField, BackendFieldType, BackendGroup } from '../../../../configuration';
import { ModelType } from '../../../../model';
import { LlamaCppField } from '../names';

const GROUP = 'speculative';

const DRAFTING = 'drafting';
const DRAFT_LENGTH = 'draftLength';

export const speculativeGroup: BackendGroup = {
  group: GROUP,
  label: 'Speculative decoding',
  headings: [
    { heading: DRAFTING, label: 'Drafting' },
    {
      heading: DRAFT_LENGTH,
      label: 'Draft length',
      description:
        'These settings take effect only with speculative decoding running and a Draft model or Speculative type set.',
    },
  ],
};

export const speculativeFields: BackendField[] = [
  {
    name: LlamaCppField.DRAFT_MODEL,
    flag: '--spec-draft-model',
    aliases: ['-md', '--model-draft'],
    label: 'Draft model',
    description:
      'A DSpark, DFlash, DFlash2, LiliCorr, Eagle3 or MTP file made for this model. Every node this deployment runs on must have it.',
    group: GROUP,
    heading: DRAFTING,
    type: BackendFieldType.MODEL_REFERENCE,
    modelType: ModelType.DRAFT,
  },
  {
    name: LlamaCppField.SPECULATIVE_TYPE,
    flag: '--spec-type',
    label: 'Speculative type',
    description:
      'Draft methods need a matching model; MTP can use built-in MTP layers. N-gram methods need no draft model.',
    group: GROUP,
    heading: DRAFTING,
    type: BackendFieldType.CHOICE,
    choices: [
      'draft-mtp',
      'draft-dflash',
      'draft-dflash2',
      'draft-lilicorr',
      'draft-dspark',
      'draft-eagle3',
      'ngram-mod',
      'ngram-simple',
      'ngram-map-k',
      'ngram-map-k4v',
      'ngram-cache',
    ],
  },
  {
    name: LlamaCppField.DRAFT_DEVICE,
    flag: '--spec-draft-device',
    aliases: ['-devd', '--device-draft'],
    label: 'Draft model GPU',
    description:
      'GPU numbered from 0 in placement order, or RAM, for the draft model and cache. Takes effect only with a Draft model chosen.',
    group: GROUP,
    heading: DRAFTING,
    type: BackendFieldType.DEVICE,
    hostName: 'none',
  },

  {
    name: LlamaCppField.DRAFT_TOKENS,
    flag: '--spec-draft-n-max',
    label: 'Draft tokens',
    description: 'Maximum tokens drafted at once.',
    group: GROUP,
    heading: DRAFT_LENGTH,
    type: BackendFieldType.INTEGER,
    min: 0,
  },
  {
    name: 'draftTokensMin',
    flag: '--spec-draft-n-min',
    label: 'Minimum draft tokens',
    description: 'Minimum draft length to check; shorter drafts are dropped.',
    group: GROUP,
    heading: DRAFT_LENGTH,
    type: BackendFieldType.INTEGER,
    min: 0,
  },
  {
    name: 'draftProbabilityMin',
    flag: '--spec-draft-p-min',
    aliases: ['--draft-p-min'],
    label: 'Minimum draft probability',
    description: 'Stop drafting below this probability, from 0 to 1. Takes effect only with a Draft model chosen.',
    group: GROUP,
    heading: DRAFT_LENGTH,
    type: BackendFieldType.NUMBER,
    min: 0,
    max: 1,
  },
];
