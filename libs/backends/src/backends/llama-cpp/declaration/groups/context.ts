import { BackendField, BackendFieldType, BackendGroup } from '../../../../configuration';
import { LlamaCppField } from '../names';

const GROUP = 'context';

const WINDOW = 'window';
const BATCHING = 'batching';
const ROPE = 'rope';

export const contextGroup: BackendGroup = {
  group: GROUP,
  label: 'Context and batching',
  headings: [
    { heading: WINDOW, label: 'Context window' },
    { heading: BATCHING, label: 'Batching' },
    { heading: ROPE, label: 'Context extension (RoPE)' },
  ],
};

export const contextFields: BackendField[] = [
  {
    name: LlamaCppField.CONTEXT_SIZE,
    flag: '--ctx-size',
    aliases: ['-c'],
    label: 'Context size',
    description: 'Context length in tokens; 0 uses the trained length.',
    group: GROUP,
    heading: WINDOW,
    type: BackendFieldType.INTEGER,
    default: 4096,
    min: 0,
  },
  {
    name: LlamaCppField.PARALLEL,
    flag: '--parallel',
    aliases: ['-np'],
    label: 'Parallel slots',
    description: 'Simultaneous requests. Each gets an equal context share unless Unified KV cache is on.',
    group: GROUP,
    heading: WINDOW,
    type: BackendFieldType.INTEGER,
    default: 1,
    min: 1,
  },
  {
    name: LlamaCppField.KV_UNIFIED,
    flag: '--kv-unified',
    offFlag: '--no-kv-unified',
    aliases: ['-kvu', '-no-kvu'],
    label: 'Unified KV cache',
    description:
      'Share context across slots. With Context size 0, allocates the trained length once across all slots. Takes effect only with Parallel slots above 1.',
    group: GROUP,
    heading: WINDOW,
    type: BackendFieldType.BOOLEAN,
  },

  {
    name: 'batchSize',
    flag: '--batch-size',
    aliases: ['-b'],
    label: 'Logical batch size',
    description: 'Tokens submitted per batch.',
    group: GROUP,
    heading: BATCHING,
    type: BackendFieldType.INTEGER,
    min: 1,
  },
  {
    name: LlamaCppField.UBATCH_SIZE,
    flag: '--ubatch-size',
    aliases: ['-ub'],
    label: 'Physical batch size',
    description: 'Tokens processed per pass.',
    group: GROUP,
    heading: BATCHING,
    type: BackendFieldType.INTEGER,
    default: 512,
    min: 1,
  },
  {
    name: 'contBatching',
    flag: '--cont-batching',
    offFlag: '--no-cont-batching',
    aliases: ['-cb', '-nocb'],
    label: 'Continuous batching',
    description: 'Let new requests join a running batch.',
    group: GROUP,
    heading: BATCHING,
    type: BackendFieldType.BOOLEAN,
  },

  {
    name: 'ropeScaling',
    flag: '--rope-scaling',
    label: 'RoPE scaling',
    description: 'Method for extending context beyond the trained length.',
    group: GROUP,
    heading: ROPE,
    type: BackendFieldType.CHOICE,
    choices: ['none', 'linear', 'yarn'],
  },
  {
    name: 'ropeScale',
    flag: '--rope-scale',
    label: 'RoPE scale',
    description: 'Context extension factor. Takes effect only with RoPE scaling set to linear or yarn.',
    group: GROUP,
    heading: ROPE,
    type: BackendFieldType.NUMBER,
    min: 0,
  },
  {
    name: 'ropeFreqBase',
    flag: '--rope-freq-base',
    label: 'RoPE frequency base',
    description: "Override the model's base frequency.",
    group: GROUP,
    heading: ROPE,
    type: BackendFieldType.NUMBER,
    min: 0,
  },
  {
    name: 'ropeFreqScale',
    flag: '--rope-freq-scale',
    label: 'RoPE frequency scale',
    description: 'Frequency multiplier applied to the base.',
    group: GROUP,
    heading: ROPE,
    type: BackendFieldType.NUMBER,
    min: 0,
  },
];
