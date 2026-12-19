/** llama.cpp's `llm_arch_is_recurrent`: no attention, so no KV cache. */
const RECURRENT_ARCHITECTURES: ReadonlySet<string> = new Set([
  'mamba',
  'mamba2',
  'rwkv6',
  'rwkv6qwen2',
  'rwkv7',
  'arwkv7',
]);

/** llama.cpp's default interval between full-attention layers, for files that do not list their recurrent layers. */
const FULL_ATTENTION_INTERVALS = new Map<string, number>([
  ['qwen3next', 4],
  ['qwen35', 4],
  ['qwen35moe', 4],
  ['qwen4exp', 4],
  ['minimax-01', 8],
]);

export interface ISwaDefault {
  pattern: number;
  denseFirst?: boolean;
  window?: number;
}

/** llama.cpp's `load_swa_pattern` defaults when the file supplies no pattern. */
const SWA_DEFAULTS = new Map<string, ISwaDefault>([
  ['gemma2', { pattern: 2, window: 4096 }],
  ['gemma3', { pattern: 6 }],
  ['gemma3n', { pattern: 5 }],
  ['gemma-embedding', { pattern: 6 }],
  ['gemma-embedding2', { pattern: 6 }],
  ['cohere2', { pattern: 4 }],
  ['cohere2moe', { pattern: 4, denseFirst: true }],
  ['olmo2', { pattern: 4 }],
  ['llama4', { pattern: 4, window: 8192 }],
  ['muse-glimmer', { pattern: 4 }],
  ['plamo3', { pattern: 8 }],
  ['smallthinker', { pattern: 4, denseFirst: true }],
  ['modern-bert', { pattern: 3, denseFirst: true }],
  ['gpt-oss', { pattern: 2 }],
  ['afmoe', { pattern: 4 }],
  ['laguna', { pattern: 4, denseFirst: true }],
  ['mellum', { pattern: 4 }],
  ['limite', { pattern: 4 }],
  ['exaone4', { pattern: 4 }],
  ['exaone-moe', { pattern: 4, window: 128 }],
  ['ergo', { pattern: 4 }],
  ['ricursive', { pattern: 5 }],
]);

/** The rows llama.cpp caches per token for these architectures' lightning indexers, each one indexer key long. */
const INDEXER_ROWS = new Map<string, number>([
  ['glm-dsa', 1],
  ['deepseek32', 1],
  ['hy_v4', 1],
  ['kimi-k31', 1],

  // A pooled indexer caches a gate beside each key, and GLM5-Next the pooled key too.
  ['hy_v4_flash', 2],
  ['glm5-next', 3],
]);

const DEEPSEEK41 = 'deepseek41';
const DEEPSEEK4_ARCHITECTURES: ReadonlySet<string> = new Set(['deepseek4', DEEPSEEK41]);

/** llama.cpp unifies these architectures' KV cache whenever several slots share it, whatever the flag says. */
const UNIFIED_KV_ARCHITECTURES: ReadonlySet<string> = new Set(['hy_v4_flash']);

/** In tensor mode, llama.cpp copies every tensor of these architectures to each GPU, weights included. */
const MIRRORED_WEIGHTS_ARCHITECTURES: ReadonlySet<string> = new Set(['hrm_text', 'metis16']);

/** In tensor mode, llama.cpp copies these architectures' whole KV cache to each GPU rather than dividing it. */
const MIRRORED_KV_ARCHITECTURES: ReadonlySet<string> = new Set([
  ...DEEPSEEK4_ARCHITECTURES,
  ...MIRRORED_WEIGHTS_ARCHITECTURES,
  'glm5-next',
]);

/** Its output layer is narrower than the vocabulary, so llama.cpp holds a second copy of the logits, padded to it. */
const PADDED_LOGITS_ARCHITECTURE = 'qwen3tts';

/** llama.cpp marks the per-layer lookup table lazy on these alone, and reads it whole on any other architecture. */
const LAZY_TABLE_ARCHITECTURES: ReadonlySet<string> = new Set(['deepseek41', 'qwen4exp', 'gemma4', 'hy_v4_flash']);

export class LlamaCppArchitecture {
  constructor(private readonly name: string | null) {}

  get recurrent(): boolean {
    return this.isIn(RECURRENT_ARCHITECTURES);
  }

  get forcesUnifiedKv(): boolean {
    return this.isIn(UNIFIED_KV_ARCHITECTURES);
  }

  /** DeepSeek 4 keeps a stream per slot even in a unified cache, each one the whole context long. */
  get keepsStreamPerSequence(): boolean {
    return this.isIn(DEEPSEEK4_ARCHITECTURES);
  }

  get deepSeek4(): boolean {
    return this.isIn(DEEPSEEK4_ARCHITECTURES);
  }

  get deepSeek41(): boolean {
    return this.name === DEEPSEEK41;
  }

  get mirrorsWeights(): boolean {
    return this.isIn(MIRRORED_WEIGHTS_ARCHITECTURES);
  }

  get mirrorsKv(): boolean {
    return this.isIn(MIRRORED_KV_ARCHITECTURES);
  }

  get padsLogits(): boolean {
    return this.name === PADDED_LOGITS_ARCHITECTURE;
  }

  get lazyTable(): boolean {
    return this.isIn(LAZY_TABLE_ARCHITECTURES);
  }

  get indexerRows(): number {
    return this.name === null ? 0 : (INDEXER_ROWS.get(this.name) ?? 0);
  }

  get swaDefault(): ISwaDefault | undefined {
    return this.name === null ? undefined : SWA_DEFAULTS.get(this.name);
  }

  get fullAttentionInterval(): number | undefined {
    return this.name === null ? undefined : FULL_ATTENTION_INTERVALS.get(this.name);
  }

  private isIn(architectures: ReadonlySet<string>): boolean {
    return this.name !== null && architectures.has(this.name);
  }
}
