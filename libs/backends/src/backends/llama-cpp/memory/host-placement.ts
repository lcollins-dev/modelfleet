import { GIB } from '../../../definition';
import { IEstimatedModel, IModelTensor } from '../../../runtime/memory/estimate';
import { LlamaCppSettings } from '../settings';
import { LlamaCppArchitecture } from './architecture';

/** llama.cpp's name for host memory, the one buffer that takes a tensor off the cards. */
const HOST_BUFFER = 'CPU';

/** llama.cpp's `LLM_FFN_EXPS_REGEX`: every expert tensor, leaving the router and any shared expert on the cards. */
const EXPERT_TENSORS = '\\.ffn_(up|down|gate|gate_up)_(ch|)exps';

const ANY_EXPERT = new RegExp(EXPERT_TENSORS);

/** llama.cpp writes one `blk\.<i>` pattern per layer, which never matches a zero-padded number. */
const LAYER_EXPERT = new RegExp(`blk\\.(0|[1-9]\\d*)${EXPERT_TENSORS}`);

/** llama.cpp's `LLM_FFN_DENSE_REGEX`: a dense layer's feed-forward weights, which `--n-cpu-ffn` writes per layer too. */
const LAYER_DENSE_FFN = /blk\.(0|[1-9]\d*)\.ffn_(up|down|gate)\./;

/** llama.cpp's input layer, the tables it reads by row. It keeps them in host memory unless an override moves them. */
const LOOKUP_TABLES: ReadonlySet<string> = new Set([
  'token_embd.weight',
  'position_embd.weight',
  'token_types.weight',
  'per_layer_token_embd.weight',
  'value_embd.weight',
  'mask_embd.weight',
]);

/** Also in llama.cpp's input layer, but read whole rather than by row. */
const HELD_INPUT_TENSORS: ReadonlySet<string> = new Set(['masked_embd_centroids.weight', 'masked_embd_ordering']);

const TOKEN_TABLE = 'token_embd.weight';

const LAZY_TABLE = 'per_layer_token_embd.weight';

const LAZY_OFF = 'off';
const LAZY_ON = 'on';

const LAZY_THRESHOLD_BYTES = 4 * GIB;

/** Unset is `auto`, which maps the file wherever the devices support it. */
const MAPPED_LOAD_MODES = new Set(['auto', 'mmap']);

const LOCKED_MAPPED_LOAD_MODE = 'mmap+mlock';

/** Where a model has none, llama.cpp reads the token table as its output layer too. */
const OUTPUT_LAYER = 'output.weight';

interface ITensorOverride {
  matches: (name: string) => boolean;
  buffer: string;
}

export interface IHostPlacement {
  /** Needs no VRAM in any load mode. */
  tensors: IModelTensor[];

  /** The share of `tensors` llama.cpp only ever reads by row. */
  readByRow: IModelTensor[];

  /** Stay on a mapping in every load mode. */
  lazy: IModelTensor[];

  /** The token table's second copy, which a model with no output layer loads onto the cards to read as one. */
  cardCopyBytes: number;
}

/**
 * llama.cpp gathers `--cpu-moe`, `--n-cpu-moe`, `--n-cpu-ffn` and `--override-tensor` into one list in the order they are passed,
 * which is the declaration's, and places a tensor by the first pattern found anywhere in its name, so a tensor another
 * card claims first stays on it. A lookup table no pattern places stays in host memory. A flag in `extraFlags` is
 * never read.
 */
export class HostPlacement implements IHostPlacement {
  readonly tensors: IModelTensor[];
  readonly readByRow: IModelTensor[];
  readonly lazy: IModelTensor[];
  readonly cardCopyBytes: number;

  constructor(
    model: Pick<IEstimatedModel, 'tensors' | 'architecture'>,
    private readonly settings: LlamaCppSettings
  ) {
    const { tensors } = model;
    const overrides = this.tensorOverrides();

    if (tensors === null || overrides === null) {
      this.tensors = [];
      this.readByRow = [];
      this.lazy = [];
      this.cardCopyBytes = 0;

      return;
    }

    const placements = [...this.layerOverrides(), ...overrides];
    const bufferOf = (name: string): string | undefined => placements.find(override => override.matches(name))?.buffer;
    const architecture = new LlamaCppArchitecture(model.architecture);

    const lazy = tensors.filter(tensor => this.isLazy(tensor, architecture));

    // llama.cpp hands a lazy table the host buffer before it reads any override, so one naming a card changes nothing.
    const host = tensors.filter(
      tensor => lazy.includes(tensor) || (bufferOf(tensor.name) ?? this.defaultBuffer(tensor.name)) === HOST_BUFFER
    );
    const tokenTable = tensors.find(tensor => tensor.name === TOKEN_TABLE);
    const tied = tensors.every(tensor => tensor.name !== OUTPUT_LAYER);
    const tokenTableBuffer = bufferOf(TOKEN_TABLE);

    /**
     * The output layer's copy follows the token table's overrides, and shares the table where they send both to the CPU.
     * An output layer left off the list reads as missing, which errs high.
     */
    const sharedWithOutput = tied && tokenTableBuffer === HOST_BUFFER;
    const copiedToCards = tied && tokenTableBuffer === undefined;

    this.tensors = host;
    this.readByRow = host.filter(
      tensor => LOOKUP_TABLES.has(tensor.name) && !(tensor === tokenTable && sharedWithOutput)
    );
    this.lazy = lazy;
    this.cardCopyBytes = tokenTable !== undefined && copiedToCards ? tokenTable.sizeBytes : 0;
  }

  get bytes(): number {
    return this.sizeOf(this.tensors);
  }

  /**
   * A table read only by row from a mapped file costs only the few rows each token pages in, and those pages are reclaimable. Every
   * other tensor is read whole each time its layer runs, so it holds its full size. A load mode that reads the file holds
   * every tensor in full, except a lazy table, which stays on a mapping of its own under any of them.
   */
  get residentBytes(): number {
    const loadMode = this.settings.loadMode;

    if (loadMode === LOCKED_MAPPED_LOAD_MODE) {
      return this.lockedBytes();
    }

    const unheld = MAPPED_LOAD_MODES.has(loadMode) ? this.readByRow : this.lazy;

    return this.sizeOf(this.tensors.filter(tensor => !unheld.includes(tensor)));
  }

  /**
   * Every shard is locked from its start to the end of its last host tensor, so card tensors between them stay in RAM
   * too. A lazy table is never locked. A scan with no offsets falls back to the host tensors alone.
   */
  private lockedBytes(): number {
    const locked = this.tensors.filter(tensor => !this.lazy.includes(tensor));

    if (this.tensors.some(tensor => tensor.offsetBytes === undefined)) {
      return this.sizeOf(this.tensors);
    }

    const shardEnds = new Map<number, number>();

    for (const tensor of locked) {
      const shard = tensor.shard ?? 0;

      shardEnds.set(shard, Math.max(shardEnds.get(shard) ?? 0, (tensor.offsetBytes ?? 0) + tensor.sizeBytes));
    }

    return [...shardEnds.values()].reduce((total, end) => total + end, 0);
  }

  private sizeOf(tensors: readonly IModelTensor[]): number {
    return tensors.reduce((total, tensor) => total + tensor.sizeBytes, 0);
  }

  private isLazy(tensor: IModelTensor, architecture: LlamaCppArchitecture): boolean {
    const lazyMode = this.settings.lazyMode;
    const eligible = tensor.name === LAZY_TABLE && architecture.lazyTable;

    if (!eligible || lazyMode === LAZY_OFF) {
      return false;
    }

    return lazyMode === LAZY_ON || tensor.sizeBytes > LAZY_THRESHOLD_BYTES;
  }

  private defaultBuffer(name: string): string | undefined {
    return LOOKUP_TABLES.has(name) || HELD_INPUT_TENSORS.has(name) ? HOST_BUFFER : undefined;
  }

  /** One override stands in for the N `--n-cpu-moe` or `--n-cpu-ffn` patterns, which sit together and share a buffer. */
  private layerOverrides(): ITensorOverride[] {
    const overrides: ITensorOverride[] = [];

    if (this.settings.allExpertsOnCpu) {
      overrides.push({ matches: name => ANY_EXPERT.test(name), buffer: HOST_BUFFER });
    }

    const expertLayers = this.settings.expertLayersOnCpu;

    if (expertLayers > 0) {
      overrides.push({ matches: name => this.layerOf(name, LAYER_EXPERT) < expertLayers, buffer: HOST_BUFFER });
    }

    const ffnLayers = this.settings.ffnLayersOnCpu;

    if (ffnLayers > 0) {
      overrides.push({ matches: name => this.layerOf(name, LAYER_DENSE_FFN) < ffnLayers, buffer: HOST_BUFFER });
    }

    return overrides;
  }

  private layerOf(name: string, pattern: RegExp): number {
    const match = pattern.exec(name);

    return match === null ? Infinity : Number(match[1]);
  }

  /** Null where any entry will not parse, since llama.cpp then refuses to start and moves nothing. */
  private tensorOverrides(): ITensorOverride[] | null {
    const overrides: ITensorOverride[] = [];

    for (const entry of this.settings.tensorOverrides.flatMap(written => written.split(','))) {
      const override = this.parseOverride(entry);

      if (override === null) {
        return null;
      }

      overrides.push(override);
    }

    return overrides;
  }

  /** Splits on the first `=`, as llama.cpp does. An empty pattern matches every tensor. */
  private parseOverride(entry: string): ITensorOverride | null {
    const separator = entry.indexOf('=');

    if (separator < 0) {
      return null;
    }

    try {
      const pattern = new RegExp(entry.slice(0, separator));

      return { matches: name => pattern.test(name), buffer: entry.slice(separator + 1) };
    } catch {
      return null;
    }
  }
}
