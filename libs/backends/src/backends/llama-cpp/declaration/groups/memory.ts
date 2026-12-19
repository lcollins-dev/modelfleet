import { BackendField, BackendFieldType, BackendGroup } from '../../../../configuration';
import { LlamaCppField } from '../names';

const CACHE_TYPES = ['f32', 'f16', 'bf16', 'f8_e4m3', 'q8_0', 'q5_1', 'q5_0', 'q4_1', 'q4_0', 'iq4_nl'];

const GROUP = 'memory';

const KV_CACHE = 'kvCache';
const PROMPT_CACHE = 'promptCache';
const LOADING = 'loading';

export const memoryGroup: BackendGroup = {
  group: GROUP,
  label: 'Memory and cache',
  headings: [
    { heading: KV_CACHE, label: 'KV cache' },
    { heading: PROMPT_CACHE, label: 'Prompt cache' },
    { heading: LOADING, label: 'Loading weights' },
  ],
};

export const memoryFields: BackendField[] = [
  {
    name: LlamaCppField.CACHE_TYPE_K,
    flag: '--cache-type-k',
    aliases: ['-ctk'],
    label: 'K cache type',
    description: 'Smaller types save memory but reduce accuracy. Some architectures refuse f8_e4m3.',
    group: GROUP,
    heading: KV_CACHE,
    type: BackendFieldType.CHOICE,
    choices: CACHE_TYPES,
    default: 'f16',
  },
  {
    name: LlamaCppField.CACHE_TYPE_V,
    flag: '--cache-type-v',
    aliases: ['-ctv'],
    label: 'V cache type',
    description: 'Quantised types require Flash attention on or auto; off causes launch failure.',
    group: GROUP,
    heading: KV_CACHE,
    type: BackendFieldType.CHOICE,
    choices: CACHE_TYPES,
    default: 'f16',
  },
  {
    name: LlamaCppField.FLASH_ATTN,
    flag: '--flash-attn',
    aliases: ['-fa'],
    label: 'Flash attention',
    description: 'Use flash attention kernels. Auto lets the backend decide.',
    group: GROUP,
    heading: KV_CACHE,
    type: BackendFieldType.CHOICE,
    choices: ['auto', 'on', 'off'],
  },
  {
    name: LlamaCppField.NO_KV_OFFLOAD,
    flag: '--no-kv-offload',
    aliases: ['-nkvo', '-kvo', '--kv-offload'],
    label: 'Keep the KV cache off the GPU',
    description: 'Use RAM to free VRAM, but reduce speed.',
    group: GROUP,
    heading: KV_CACHE,
    type: BackendFieldType.BOOLEAN,
  },
  {
    name: LlamaCppField.SWA_FULL,
    flag: '--swa-full',
    label: 'Full sliding-window cache',
    description: 'Cache the whole context, using more VRAM. Takes effect only with a model that uses sliding windows.',
    group: GROUP,
    heading: KV_CACHE,
    type: BackendFieldType.BOOLEAN,
  },

  {
    name: LlamaCppField.PROMPT_CACHE,
    flag: '--cache-ram',
    aliases: ['-cram'],
    label: 'Prompt cache (MiB)',
    description: 'RAM limit in MiB. 0 disables it.',
    group: GROUP,
    heading: PROMPT_CACHE,
    type: BackendFieldType.INTEGER,
    min: 0,
  },
  {
    name: 'cacheReuse',
    flag: '--cache-reuse',
    label: 'Cache reuse',
    description:
      'Minimum reusable prompt chunk in tokens; 0 disables reuse. Takes effect only with Prompt cache (MiB) other than 0.',
    group: GROUP,
    heading: PROMPT_CACHE,
    type: BackendFieldType.INTEGER,
    min: 0,
  },
  {
    name: LlamaCppField.CONTEXT_CHECKPOINTS,
    flag: '--ctx-checkpoints',
    aliases: ['-ctxcp', '--swa-checkpoints'],
    label: 'Context checkpoints',
    description:
      'Checkpoints per slot, each using RAM. 0 disables them. Takes effect only with a model that uses sliding windows or recurrent state.',
    group: GROUP,
    heading: PROMPT_CACHE,
    type: BackendFieldType.INTEGER,
    min: 0,
  },

  {
    name: LlamaCppField.LOAD_MODE,
    flag: '--load-mode',
    aliases: ['-lm'],
    label: 'Load mode',
    description: 'Weight loading method. Mlock prevents swapping weights out of RAM.',
    group: GROUP,
    heading: LOADING,
    type: BackendFieldType.CHOICE,
    choices: ['auto', 'none', 'mmap', 'mlock', 'mmap+mlock', 'dio'],
  },
  {
    name: LlamaCppField.LAZY_MODE,
    flag: '--lazy-mode',
    aliases: ['-lzm'],
    label: 'Lazy mode',
    description:
      'Read lookup tables from disk to save memory. Auto does this above 4 GiB; on at any size; off never. Takes effect only with a model that has a per-layer lookup table.',
    group: GROUP,
    heading: LOADING,
    type: BackendFieldType.CHOICE,
    choices: ['auto', 'on', 'off'],
  },
];
