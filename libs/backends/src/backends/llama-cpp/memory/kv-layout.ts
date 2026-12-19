import { IEstimatedModel } from '../../../runtime/memory/estimate';
import { LlamaCppArchitecture } from './architecture';

const PAD_CELLS = 256;

/** llama.cpp adds an indexer cache to DeepSeek 4 layers with this compression ratio. */
const DEEPSEEK4_CSA_RATIO = 4;

export interface IKvLayer {
  /** Per stream. */
  cells: number;

  keyElements: number;
  valueElements: number;

  /** Holds a sliding window, so it has no indexer. */
  window: boolean;

  /** llama.cpp cannot roll a sliding window back, so a slot checkpoints it unless the window holds the whole context. */
  checkpointed: boolean;

  /** Whole on every GPU in tensor mode, rather than divided between them. */
  mirrored: boolean;
}

export interface IKvShape {
  layerCount: number;
  embeddingLength: number;
  headCount: number;
  headCountKv: number;
  cellsPerSequence: number;
  ubatchSize: number;

  /** Slots sharing one stream: a unified cache's window holds a window for each. */
  sequencesPerStream: number;
  swaFull: boolean;

  nextnLoaded: boolean;
}

type LayoutModel = Pick<IEstimatedModel, 'architecture' | 'attention'>;

/** llama.cpp pads the context, and each sequence's share of it, to a whole number of cell blocks. */
export class KvCells {
  padded(cells: number): number {
    return Math.ceil(cells / PAD_CELLS) * PAD_CELLS;
  }
}

export class KvLayout {
  private readonly architecture: LlamaCppArchitecture;
  private readonly cells = new KvCells();

  constructor(
    private readonly model: LayoutModel,
    private readonly shape: IKvShape
  ) {
    this.architecture = new LlamaCppArchitecture(model.architecture);
  }

  layers(): IKvLayer[] {
    if (this.architecture.recurrent) {
      return [];
    }

    if (this.architecture.deepSeek4) {
      const ratios = this.model.attention?.compressRatios;

      if (ratios !== null && ratios !== undefined) {
        return this.deepSeek4Layers(ratios);
      }
    }

    const layers = this.attentionLayers();

    return [...layers, ...this.indexerLayers(layers)];
  }

  recurrentLayerCount(): number {
    const trunk = this.trunkLayerCount();

    if (this.architecture.recurrent) {
      return trunk;
    }

    return Array.from({ length: trunk }, (_, layer) => layer).filter(layer => this.isRecurrentLayer(layer)).length;
  }

  private trunkLayerCount(): number {
    const nextn = this.model.attention?.nextnLayerCount ?? 0;

    return this.shape.layerCount - (this.shape.nextnLoaded ? 0 : nextn);
  }

  private attentionLayers(): IKvLayer[] {
    const attention = this.model.attention;
    const mla = (attention?.keyLengthMla ?? 0) > 0 && (attention?.valueLengthMla ?? 0) > 0;
    const mirrored = this.architecture.mirrorsKv;
    const windowCells = this.slidingWindowCells();
    const layers: IKvLayer[] = [];

    for (let layer = 0; layer < this.trunkLayerCount(); layer += 1) {
      const headsKv = this.headCountKvOf(layer);

      if (headsKv === 0 || this.isRecurrentLayer(layer)) {
        continue;
      }

      const window = windowCells > 0 && this.isWindowLayer(layer);

      layers.push({
        cells: window ? windowCells : this.shape.cellsPerSequence,
        keyElements: this.keyLengthOf(window) * headsKv,
        valueElements: mla ? 0 : this.valueLengthOf(window) * headsKv,
        window,
        checkpointed: window && !this.shape.swaFull,
        mirrored,
      });
    }

    return layers;
  }

  /**
   * Each full-attention layer also holds a cache of the indexer's keys, which tensor mode mirrors on every architecture.
   * A window layer has no indexer.
   */
  private indexerLayers(layers: readonly IKvLayer[]): IKvLayer[] {
    const keyElements = this.architecture.indexerRows * (this.model.attention?.indexerKeyLength ?? 0);

    if (keyElements <= 0) {
      return [];
    }

    return layers
      .filter(layer => !layer.window)
      .map(layer => ({
        cells: layer.cells,
        keyElements,
        valueElements: 0,
        window: false,
        checkpointed: false,
        mirrored: true,
      }));
  }

  /**
   * llama.cpp stores DeepSeek 4 as K-only caches: a raw sliding window on every layer, and a cache compressed by each
   * layer's ratio. The compressor's state planes are left out, at a few MiB per stream.
   */
  private deepSeek4Layers(ratios: readonly number[]): IKvLayer[] {
    const isV41 = this.architecture.deepSeek41;
    const windowCells = this.slidingWindowCells();
    const indexerLength = this.model.attention?.indexerKeyLength ?? 0;
    const layers: IKvLayer[] = [];

    for (let layer = 0; layer < this.trunkLayerCount(); layer += 1) {
      const headsKv = this.headCountKvOf(layer);
      const key = this.keyLengthOf(false);

      layers.push({
        cells: windowCells > 0 ? windowCells : this.shape.cellsPerSequence,
        keyElements: this.keyLengthOf(true) * headsKv,
        valueElements: 0,
        window: true,
        checkpointed: !this.shape.swaFull,
        mirrored: true,
      });

      const ratio = ratios[layer] ?? 0;

      if (ratio <= 0) {
        continue;
      }

      const compressedCells = this.cells.padded(Math.max(Math.ceil(this.shape.cellsPerSequence / ratio), 1));

      layers.push({
        cells: compressedCells,
        keyElements: isV41 ? key + indexerLength : key * headsKv,
        valueElements: 0,
        window: false,
        checkpointed: false,
        mirrored: true,
      });

      if (!isV41 && ratio === DEEPSEEK4_CSA_RATIO && indexerLength > 0) {
        layers.push({
          cells: compressedCells,
          keyElements: indexerLength,
          valueElements: 0,
          window: false,
          checkpointed: false,
          mirrored: true,
        });
      }
    }

    return layers;
  }

  private headCountKvOf(layer: number): number {
    return this.model.attention?.headCountKvByLayer?.[layer] ?? this.shape.headCountKv;
  }

  /** Without a stated length, llama.cpp divides the embedding by the first layer's head count alone. */
  private inferredLength(): number {
    const firstHeads = this.model.attention?.headCountByLayer?.[0] ?? this.shape.headCount;

    return firstHeads > 0 ? Math.floor(this.shape.embeddingLength / firstHeads) : 0;
  }

  private keyLengthOf(window: boolean): number {
    const full = this.model.attention?.keyLength ?? this.inferredLength();

    return window ? (this.model.attention?.keyLengthSwa ?? full) : full;
  }

  private valueLengthOf(window: boolean): number {
    const full = this.model.attention?.valueLength ?? this.inferredLength();

    return window ? (this.model.attention?.valueLengthSwa ?? full) : full;
  }

  private slidingWindowCells(): number {
    const window = this.model.attention?.slidingWindow ?? this.architecture.swaDefault?.window ?? 0;

    if (window <= 0) {
      return 0;
    }

    if (this.shape.swaFull) {
      return this.shape.cellsPerSequence;
    }

    return this.cells.padded(
      Math.min(this.shape.cellsPerSequence, window * this.shape.sequencesPerStream + this.shape.ubatchSize)
    );
  }

  private isWindowLayer(layer: number): boolean {
    const stated = this.model.attention?.slidingWindowPattern;

    if (Array.isArray(stated)) {
      return (stated[layer] ?? 0) !== 0;
    }

    const fallback = this.architecture.swaDefault;
    const pattern = typeof stated === 'number' ? stated : fallback?.pattern;

    if (pattern === undefined || layer >= this.trunkLayerCount()) {
      return false;
    }

    if (pattern === 0) {
      return true;
    }

    return fallback?.denseFirst === true ? layer % pattern !== 0 : layer % pattern < pattern - 1;
  }

  private isRecurrentLayer(layer: number): boolean {
    const listed = this.model.attention?.recurrentLayers;

    if (listed !== null && listed !== undefined) {
      return (listed[layer] ?? 0) !== 0;
    }

    const interval = this.model.attention?.fullAttentionInterval ?? this.architecture.fullAttentionInterval;

    return interval !== undefined && interval > 0 && layer < this.shape.layerCount && (layer + 1) % interval !== 0;
  }
}
