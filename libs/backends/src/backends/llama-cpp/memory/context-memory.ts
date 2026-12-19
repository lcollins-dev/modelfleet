import { IKvLayer } from './kv-layout';

/** Fitted to llama.cpp's compute buffer, so coarse. */
const COMPUTE_BYTES_PER_BATCHED_ELEMENT = 64;

/** `GGML_SCHED_MAX_COPIES`, the build default: each card holds this many copies of its inputs when pipelined. */
const PIPELINE_COPIES = 4;

/** The attention mask is f16 under flash attention and f32 without. */
const FLASH_MASK_BYTES = 2;
const MASK_BYTES = 4;

/** Without flash attention the KQ scores are f32, and the softmax overwrites them. */
const SCORE_BYTES = 4;

/** Recurrent state elements per embedding element and layer. They differ by architecture, so this is coarse. */
const RECURRENT_STATE_ELEMENTS = 64;
const RECURRENT_STATE_BYTES = 4;

export interface IContextInputs {
  embeddingLength: number;
  headCount: number;

  cellsPerSequence: number;
  streams: number;
  slots: number;
  ubatchSize: number;

  keyElementBytes: number;
  valueElementBytes: number;

  layers: IKvLayer[];
  recurrentLayers: number;

  kvOffloaded: boolean;
  flashAttention: boolean;

  pipelined: boolean;
}

export class ContextMemory {
  constructor(readonly inputs: IContextInputs) {}

  get batchTokens(): number {
    return Math.min(this.inputs.cellsPerSequence * this.inputs.streams, this.inputs.ubatchSize);
  }

  cacheBytes(copies: number): number {
    const total = this.inputs.layers.reduce(
      (sum, layer) => sum + this.layerBytes(layer) * (layer.mirrored ? copies : 1),
      0
    );

    return Math.round(total);
  }

  mirroredCacheBytes(): number {
    return this.inputs.layers
      .filter(layer => layer.mirrored)
      .reduce((total, layer) => total + this.layerBytes(layer), 0);
  }

  /**
   * A slot keeps its own checkpoints of what it cannot roll back: its sliding-window cache, or its recurrent state. In a
   * unified cache a slot's window is its share of the stream.
   */
  checkpointBytes(checkpointsPerSlot: number): number {
    const { slots, streams, recurrentLayers, embeddingLength } = this.inputs;
    const sequencesPerStream = slots / streams;
    const windowed = this.inputs.layers
      .filter(layer => layer.checkpointed)
      .reduce((sum, layer) => sum + this.streamBytes(layer) / sequencesPerStream, 0);
    const recurrent = recurrentLayers * embeddingLength * RECURRENT_STATE_ELEMENTS * RECURRENT_STATE_BYTES;

    return Math.round(checkpointsPerSlot * slots * (windowed + recurrent));
  }

  computeBytes(): number {
    const totalContext = this.inputs.cellsPerSequence * this.inputs.streams;
    const maskBytes = this.inputs.flashAttention ? FLASH_MASK_BYTES : MASK_BYTES;
    const mask = this.inputs.kvOffloaded ? totalContext * this.batchTokens * maskBytes : 0;
    const copies = this.inputs.pipelined ? PIPELINE_COPIES : 1;

    return copies * mask + this.activationBytes() + this.scoreBytes();
  }

  activationBytes(): number {
    return this.inputs.ubatchSize * this.inputs.embeddingLength * COMPUTE_BYTES_PER_BATCHED_ELEMENT;
  }

  /** Flash attention computes its scores in place. Without it the graph holds them as a matrix per stream of cells. */
  private scoreBytes(): number {
    if (this.inputs.flashAttention || !this.inputs.kvOffloaded) {
      return 0;
    }

    const tokens = Math.min(this.inputs.cellsPerSequence, this.inputs.ubatchSize);

    return this.inputs.cellsPerSequence * tokens * this.inputs.headCount * SCORE_BYTES;
  }

  private streamBytes(layer: IKvLayer): number {
    return (
      layer.cells *
      (layer.keyElements * this.inputs.keyElementBytes + layer.valueElements * this.inputs.valueElementBytes)
    );
  }

  private layerBytes(layer: IKvLayer): number {
    return this.streamBytes(layer) * this.inputs.streams;
  }
}
