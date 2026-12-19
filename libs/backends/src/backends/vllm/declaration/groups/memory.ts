import { BackendField, BackendFieldType, BackendGroup } from '../../../../configuration';
import { VllmField } from '../names';

// The pinned image's list, so moving the pin means refreshing it.
const KV_CACHE_TYPES = [
  'auto',
  'float16',
  'bfloat16',
  'fp8',
  'fp8_e4m3',
  'fp8_e5m2',
  'fp8_inc',
  'fp8_ds_mla',
  'nvfp4_ds_mla',
  'mxfp4_mla',
  'fp8_per_token_head',
  'int8_per_token_head',
  'int4_per_token_head',
  'nvfp4',
  'nvfp4_4over6',
  'turboquant_k8v4',
  'turboquant_4bit_nc',
  'turboquant_k3v4_nc',
  'turboquant_3bit_nc',
  'octave_k3v4',
  'octave_k3v3',
  'octave_k3v3_compact',
  'ultraquant_4bit',
];

const GROUP = 'memory';

const SHARE = 'share';
const BATCHING = 'batching';
const GRAPHS = 'graphs';

export const memoryGroup: BackendGroup = {
  group: GROUP,
  label: 'Memory and batching',
  headings: [
    { heading: SHARE, label: 'Memory share and cache' },
    { heading: BATCHING, label: 'Batching' },
    { heading: GRAPHS, label: 'Compilation and CUDA graphs' },
  ],
};

export const memoryFields: BackendField[] = [
  {
    name: VllmField.GPU_MEMORY_UTILIZATION,
    flag: '--gpu-memory-utilization',
    aliases: ['--device-memory-utilization'],
    label: 'GPU memory share',
    description: 'Share of each GPU reserved for this instance, from 0.05 to 1, including weights and cache.',
    group: GROUP,
    heading: SHARE,
    type: BackendFieldType.NUMBER,
    default: 0.92,
    min: 0.05,
    max: 1,
  },
  {
    name: 'maxModelLen',
    flag: '--max-model-len',
    label: 'Context length',
    description:
      'Maximum prompt and answer tokens; -1 uses the cache capacity. Launch fails if the memory share cannot cache one request.',
    group: GROUP,
    heading: SHARE,
    type: BackendFieldType.INTEGER,
    min: -1,
  },
  {
    name: 'allowLongMaxModelLen',
    variable: 'VLLM_ALLOW_LONG_MAX_MODEL_LEN',
    label: 'Allow a longer context',
    description:
      'Permit context beyond the model limit; otherwise launch fails. Quality may drop. Takes effect only with Context length above the model maximum.',
    group: GROUP,
    heading: SHARE,
    type: BackendFieldType.BOOLEAN,
  },
  {
    name: 'kvCacheDtype',
    flag: '--kv-cache-dtype',
    label: 'KV cache type',
    description: 'Cache precision. fp8 holds about twice as many tokens.',
    group: GROUP,
    heading: SHARE,
    type: BackendFieldType.CHOICE,
    choices: KV_CACHE_TYPES,
  },
  {
    name: 'enablePrefixCaching',
    flag: '--enable-prefix-caching',
    offFlag: '--no-enable-prefix-caching',
    label: 'Prefix caching',
    description: 'Reuse cached prompt prefixes across requests.',
    group: GROUP,
    heading: SHARE,
    type: BackendFieldType.BOOLEAN,
  },

  {
    name: 'maxNumSeqs',
    flag: '--max-num-seqs',
    label: 'Concurrent requests',
    description: 'Maximum simultaneous requests. Fewer leave more memory per request.',
    group: GROUP,
    heading: BATCHING,
    type: BackendFieldType.INTEGER,
    min: 1,
  },
  {
    name: 'maxNumBatchedTokens',
    flag: '--max-num-batched-tokens',
    label: 'Batch tokens',
    description:
      'Tokens read per step across all requests. Higher values speed up long prompts but leave less memory for cache.',
    group: GROUP,
    heading: BATCHING,
    type: BackendFieldType.INTEGER,
    min: 1,
  },
  {
    name: 'streamInterval',
    flag: '--stream-interval',
    label: 'Stream interval',
    description: 'Tokens per streamed chunk. Larger chunks reduce host work but stream less smoothly.',
    group: GROUP,
    heading: BATCHING,
    type: BackendFieldType.INTEGER,
    min: 1,
  },
  {
    name: 'performanceMode',
    flag: '--performance-mode',
    label: 'Performance mode',
    description: 'Interactivity favours request speed; throughput favours total tokens across requests.',
    group: GROUP,
    heading: BATCHING,
    type: BackendFieldType.CHOICE,
    choices: ['balanced', 'interactivity', 'throughput'],
  },

  {
    name: 'enforceEager',
    flag: '--enforce-eager',
    aliases: ['--no-enforce-eager'],
    label: 'Eager mode',
    description: 'Start sooner and use less memory, but run slower.',
    group: GROUP,
    heading: GRAPHS,
    type: BackendFieldType.BOOLEAN,
  },
  {
    name: 'optimizationLevel',
    flag: '--optimization-level',
    aliases: ['-O'],
    label: 'Optimisation level',
    description:
      '0 skips compilation and CUDA graphs; 1 captures parts; 2 captures whole models; 3 matches 2. Lower levels start sooner and leave more cache memory. Takes effect only with Eager mode off.',
    group: GROUP,
    heading: GRAPHS,
    type: BackendFieldType.INTEGER,
    min: 0,
    max: 3,
  },
  {
    name: 'maxCudagraphCaptureSize',
    flag: '--max-cudagraph-capture-size',
    label: 'Largest captured batch',
    description:
      'Maximum batch size for CUDA graphs. Smaller values start sooner and leave more cache memory, but slow larger batches. Takes effect only with Eager mode off.',
    group: GROUP,
    heading: GRAPHS,
    type: BackendFieldType.INTEGER,
    min: 1,
  },
];
