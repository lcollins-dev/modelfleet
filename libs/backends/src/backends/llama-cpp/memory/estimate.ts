import { MIB } from '../../../definition';
import {
  IMissingEstimateInput,
  IEstimatedModel,
  IModelTensor,
  IVramEstimate,
  IVramEstimateInput,
  computedEstimate,
  EstimateBasis,
  missingConfiguration,
  missingModelMetadata,
  unavailableEstimate,
  weightsEstimate,
} from '../../../runtime/memory/estimate';
import { LlamaCppField } from '../declaration';
import { LlamaCppSettings } from '../settings';
import { LlamaCppArchitecture } from './architecture';
import { ContextMemory } from './context-memory';
import { HostPlacement } from './host-placement';
import { KvCells, KvLayout } from './kv-layout';
import { ProjectorMemory } from './projector-memory';

/**
 * The CUDA context, cuBLAS handles and allocator slack. Measured on an RTX 5090 with llama.cpp v1.1.1, as the VRAM
 * nvidia-smi gives the process less the weights and buffers llama.cpp logs: 563 to 566 MiB over three launches.
 */
const RUNTIME_BYTES_PER_DEVICE = 566 * MIB;

const LOGIT_BYTES = 4;

/** Bytes one element of the key or value cache takes, from each ggml type's block size over its 32 elements. */
const CACHE_TYPE_BYTES = new Map<string, number>([
  ['f32', 4],
  ['f16', 2],
  ['bf16', 2],
  ['f8_e4m3', 1],
  ['q8_0', 34 / 32],
  ['q5_1', 24 / 32],
  ['q5_0', 22 / 32],
  ['q4_1', 20 / 32],
  ['q4_0', 18 / 32],
  ['iq4_nl', 18 / 32],
]);

/** llama.cpp gives a draft its own f16 key and value caches, whatever the main model's are. */
const DRAFT_ELEMENT_BYTES = 2;

const LAYER_INDEX = /^blk\.(\d+)\./;

type RequiredMetadata = 'layerCount' | 'embeddingLength' | 'headCount' | 'headCountKv' | 'contextLength';

/** Bytes llama.cpp puts whole on one card rather than dividing them by the split. */
export interface ICardBoundBytes {
  card: number;
  bytes: number;

  /** The share of `bytes` the estimate counts as overhead rather than weights or cache. */
  overheadBytes: number;
}

interface IStreams {
  cellsPerSequence: number;
  streams: number;
  slots: number;
}

export class LlamaCppEstimate {
  readonly projector: ProjectorMemory;

  private readonly architecture: LlamaCppArchitecture;
  private readonly model: IEstimatedModel;
  private readonly placement: HostPlacement;
  private readonly context: ContextMemory | IMissingEstimateInput[];
  private readonly draft: ContextMemory | null;
  private readonly cells = new KvCells();

  constructor(
    private readonly input: IVramEstimateInput,
    private readonly settings: LlamaCppSettings
  ) {
    this.architecture = new LlamaCppArchitecture(input.model.architecture);
    this.model = this.loadedModel();
    this.placement = new HostPlacement(this.model, settings);
    this.projector = new ProjectorMemory(input, settings);
    this.context = this.resolveContext();
    this.draft = Array.isArray(this.context) ? null : this.draftContext(this.context);
  }

  vramEstimate(): IVramEstimate {
    return Array.isArray(this.context)
      ? unavailableEstimate(this.context, this.promptCacheBytes())
      : this.computedFrom(this.context);
  }

  /** What tensor mode copies whole onto every card, counted once per card. */
  mirroredBytes(): number {
    const copies = this.kvCopies();

    if (copies === 1 || Array.isArray(this.context)) {
      return 0;
    }

    const cache = this.context.inputs.kvOffloaded ? this.context.mirroredCacheBytes() : 0;
    const weights = this.architecture.mirrorsWeights ? this.cardWeightBytes() : 0;

    return Math.round(cache * copies) + weights * copies;
  }

  /** Each card named for the projector or the draft, and the runtime a named card the model leaves empty needs. */
  cardBoundBytes(): ICardBoundBytes[] {
    const { projector, draft } = this;
    const bound: ICardBoundBytes[] = [];

    if (projector.onCard) {
      bound.push({
        card: projector.card,
        bytes: projector.weightsBytes + projector.computeBytes,
        overheadBytes: projector.computeBytes,
      });
    }

    const draftCard = this.draftCard();

    // A draft whose header lacks what the context sizing needs still moves its file.
    if (draftCard !== undefined && this.draftBytes() > 0) {
      const cacheBytes = draft !== null && draft.inputs.kvOffloaded ? draft.cacheBytes(1) : 0;
      const computeBytes = draft === null ? 0 : draft.computeBytes();

      bound.push({
        card: draftCard,
        bytes: this.draftBytes() + cacheBytes + computeBytes,
        overheadBytes: computeBytes,
      });
    }

    const runtimeOnly = this.cardsBesideModel(bound.map(entry => entry.card));

    return [
      ...bound,
      ...runtimeOnly.map(card => ({ card, bytes: RUNTIME_BYTES_PER_DEVICE, overheadBytes: RUNTIME_BYTES_PER_DEVICE })),
    ];
  }

  private computedFrom(context: ContextMemory): IVramEstimate {
    const { placement, projector, draft } = this;
    const { kvOffloaded } = context.inputs;
    const draftInRam = this.settings.draftInRam;

    // llama.cpp reads a projector it does not offload into a host buffer, so all of it is resident.
    const projectorInRamBytes = this.settings.projectorOffloaded ? 0 : projector.weightsBytes;
    const draftInRamBytes = draftInRam ? this.draftBytes() : 0;
    const draftHostBytes = draft === null || !draftInRam ? 0 : draft.cacheBytes(1) + draft.computeBytes();
    const hostWeightsBytes = placement.bytes + projectorInRamBytes + draftInRamBytes;
    const companions = weightsEstimate({
      bytes:
        this.input.companions.reduce((total, companion) => total + companion.sizeBytes, 0) -
        projectorInRamBytes -
        draftInRamBytes,
      factor: 1,
      overheadBytesPerDevice: 0,
      deviceCount: this.input.deviceCount,
    });
    const copies = kvOffloaded ? this.kvCopies() : 1;
    const cacheBytes = context.cacheBytes(copies) + (draft === null || draftInRam ? 0 : draft.cacheBytes(1));
    const boundOverheadBytes = this.cardBoundBytes().reduce((total, entry) => total + entry.overheadBytes, 0);

    return computedEstimate({
      basis: EstimateBasis.METADATA,
      weightsBytes:
        this.cardWeightBytes() * this.weightCopies() + companions.weightsBytes + this.settings.moeCacheBytes,
      kvCacheBytes: kvOffloaded ? cacheBytes : 0,
      overheadBytes: this.overheadBytes(context) + boundOverheadBytes + this.speechLogitsBytes(context),
      hostWeightsBytes,
      hostResidentBytes:
        placement.residentBytes +
        projectorInRamBytes +
        (projector.onCard ? 0 : projector.computeBytes) +
        draftInRamBytes +
        draftHostBytes +
        (kvOffloaded ? 0 : cacheBytes) +
        (this.settings.computesOnCpu ? context.activationBytes() : 0),
      hostCacheBytes: this.promptCacheBytes() + context.checkpointBytes(this.settings.checkpointsPerSlot),
    });
  }

  private draftBytes(): number {
    return this.input.companions
      .filter(companion => companion.field === LlamaCppField.DRAFT_MODEL)
      .reduce((total, companion) => total + companion.sizeBytes, 0);
  }

  /**
   * Undefined where the draft follows the model's cards: unset, in RAM, or named as the one card the model uses, which
   * llama.cpp cannot tell from following it.
   */
  private draftCard(): number | undefined {
    const card = this.settings.draftCard(this.input.deviceCount);

    return card === 0 && this.modelCardCount() === 1 ? undefined : card;
  }

  /** Whether the draft has devices of its own, which stops it sharing the model's compute buffers. */
  private draftApart(): boolean {
    return this.draftCard() !== undefined || this.settings.draftInRam;
  }

  /** `none` holds the model to the first card. */
  private modelCardCount(): number {
    return this.settings.unsplit ? Math.min(this.input.deviceCount, 1) : this.input.deviceCount;
  }

  private cardsBesideModel(cards: readonly number[]): number[] {
    return [...new Set(cards)].filter(card => card >= this.modelCardCount());
  }

  /** Beside a speaking projector, llama-server reserves logits for every token of the physical batch. */
  private speechLogitsBytes(context: ContextMemory): number {
    if (!this.projector.speaks) {
      return 0;
    }

    const copies = this.architecture.padsLogits ? 2 : 1;

    return context.batchTokens * (this.input.model.attention?.vocabularySize ?? 0) * LOGIT_BYTES * copies;
  }

  /** llama.cpp loads NextN tensors only with `draft-mtp`. */
  private loadedModel(): IEstimatedModel {
    const { model } = this.input;
    const nextnLayers = model.attention?.nextnLayerCount ?? 0;

    if (model.tensors === null || model.layerCount === null || nextnLayers <= 0 || this.settings.loadsNextn) {
      return model;
    }

    const trunkLayers = model.layerCount - nextnLayers;

    return { ...model, tensors: model.tensors.filter(tensor => !this.isLayerFrom(tensor.name, trunkLayers)) };
  }

  private isLayerFrom(name: string, firstLayer: number): boolean {
    const layer = LAYER_INDEX.exec(name);

    return layer !== null && Number(layer[1]) >= firstLayer;
  }

  private cardWeightBytes(): number {
    const skippedBytes = this.sizeOf(this.input.model.tensors ?? []) - this.sizeOf(this.model.tensors ?? []);

    return this.input.model.sizeBytes - skippedBytes - this.placement.bytes + this.placement.cardCopyBytes;
  }

  private sizeOf(tensors: readonly IModelTensor[]): number {
    return tensors.reduce((total, tensor) => total + tensor.sizeBytes, 0);
  }

  private kvCopies(): number {
    return this.settings.splitsByTensor ? this.input.deviceCount : 1;
  }

  private weightCopies(): number {
    return this.architecture.mirrorsWeights ? this.kvCopies() : 1;
  }

  private promptCacheBytes(): number {
    return this.settings.promptCacheBytes((this.input.model.attention?.decisionType ?? null) !== null);
  }

  /** A draft on devices of its own computes there, which `cardBoundBytes` and the RAM count. */
  private overheadBytes(context: ContextMemory): number {
    const draft = this.draftApart() ? null : this.draft;

    return this.modelCardCount() * Math.round(RUNTIME_BYTES_PER_DEVICE + this.contextComputeBytes(context, draft));
  }

  /**
   * A draft never computes while its target does, so it allocates in the target's compute buffers, unless either one
   * pipelines or the MoE cache may borrow those buffers.
   */
  private contextComputeBytes(context: ContextMemory, draft: ContextMemory | null): number {
    if (draft === null) {
      return context.computeBytes();
    }

    const shared = !context.inputs.pipelined && !draft.inputs.pipelined && this.settings.moeCacheBytes === 0;

    return shared
      ? Math.max(context.computeBytes(), draft.computeBytes())
      : context.computeBytes() + draft.computeBytes();
  }

  private pipelines(kvOffloaded: boolean): boolean {
    return this.splitsAcrossCards(kvOffloaded) && !this.settings.overridesTensors && this.settings.moeCacheBytes === 0;
  }

  private splitsAcrossCards(kvOffloaded: boolean): boolean {
    return this.input.deviceCount > 1 && kvOffloaded && this.settings.splitsByLayer;
  }

  /**
   * The draft takes the main context's length and the main launch's split, but not its tensor overrides, so it pipelines
   * where the main model may not. Null where the draft's header lacks what the sizing needs, which leaves its file alone.
   */
  private draftContext(context: ContextMemory): ContextMemory | null {
    const metadata = this.input.companions.find(companion => companion.field === LlamaCppField.DRAFT_MODEL)?.metadata;

    if (metadata === undefined || metadata === null) {
      return null;
    }

    const { layerCount, embeddingLength, headCount, headCountKv } = metadata;

    if (
      layerCount === null ||
      embeddingLength === null ||
      headCount === null ||
      headCountKv === null ||
      layerCount <= 0 ||
      embeddingLength <= 0 ||
      headCount <= 0 ||
      headCountKv <= 0
    ) {
      return null;
    }

    const { inputs } = context;
    const layout = new KvLayout(
      { architecture: null, attention: null },
      {
        layerCount,
        embeddingLength,
        headCount,
        headCountKv,
        cellsPerSequence: inputs.cellsPerSequence,
        ubatchSize: inputs.ubatchSize,
        sequencesPerStream: inputs.slots / inputs.streams,
        swaFull: false,
        nextnLoaded: true,
      }
    );

    return new ContextMemory({
      ...inputs,
      embeddingLength,
      headCount,
      keyElementBytes: DRAFT_ELEMENT_BYTES,
      valueElementBytes: DRAFT_ELEMENT_BYTES,
      layers: layout.layers(),
      recurrentLayers: 0,
      pipelined: !this.draftApart() && this.splitsAcrossCards(inputs.kvOffloaded),
    });
  }

  private resolveContext(): ContextMemory | IMissingEstimateInput[] {
    const { model } = this.input;
    const { settings } = this;
    const missing: IMissingEstimateInput[] = [];
    const recurrent = this.architecture.recurrent;

    const layerCount = this.requiredMetadata('layerCount', missing);
    const embeddingLength = this.requiredMetadata('embeddingLength', missing);
    const headCount = recurrent ? (model.headCount ?? 0) : this.requiredMetadata('headCount', missing);
    const headCountKv = recurrent ? (model.headCountKv ?? 0) : this.requiredMetadata('headCountKv', missing);

    const ubatchSize = this.requiredConfiguration(settings.ubatchSize, LlamaCppField.UBATCH_SIZE, missing);
    const streams = this.resolveStreams(missing);
    const keyElementBytes = this.cacheTypeBytes(settings.keyCacheType, LlamaCppField.CACHE_TYPE_K, missing);
    const valueElementBytes = this.cacheTypeBytes(settings.valueCacheType, LlamaCppField.CACHE_TYPE_V, missing);
    const { kvOffloaded } = settings;

    if (
      layerCount === undefined ||
      embeddingLength === undefined ||
      headCount === undefined ||
      headCountKv === undefined ||
      ubatchSize === undefined ||
      streams === undefined ||
      keyElementBytes === undefined ||
      valueElementBytes === undefined
    ) {
      return missing;
    }

    const layout = new KvLayout(model, {
      layerCount,
      embeddingLength,
      headCount,
      headCountKv,
      cellsPerSequence: streams.cellsPerSequence,
      ubatchSize,
      sequencesPerStream: streams.slots / streams.streams,
      swaFull: settings.swaFull,
      nextnLoaded: settings.loadsNextn,
    });

    return new ContextMemory({
      embeddingLength,
      headCount,
      cellsPerSequence: streams.cellsPerSequence,
      streams: streams.streams,
      slots: streams.slots,
      ubatchSize,
      keyElementBytes,
      valueElementBytes,
      layers: layout.layers(),
      recurrentLayers: layout.recurrentLayerCount(),
      kvOffloaded,
      flashAttention: settings.flashAttention,
      pipelined: this.pipelines(kvOffloaded),
    });
  }

  /** A unified cache gives every slot the whole padded context in one stream. */
  private resolveStreams(missing: IMissingEstimateInput[]): IStreams | undefined {
    const { slots } = this.settings;
    const requested = this.requestedContext(missing);

    if (requested === undefined) {
      return undefined;
    }

    const unified = this.settings.kvUnified || (slots > 1 && this.architecture.forcesUnifiedKv);

    if (!unified) {
      return {
        cellsPerSequence: this.cells.padded(Math.floor(this.cells.padded(requested) / slots)),
        streams: slots,
        slots,
      };
    }

    const streams = this.architecture.keepsStreamPerSequence ? slots : 1;

    return { cellsPerSequence: this.cells.padded(requested), streams, slots };
  }

  /**
   * With context size zero, fit allocates one trained context length per slot before placement decisions. Tensor mode
   * disables fit, and a unified cache asks fit for one stream, so both share one trained context length across all slots.
   * A cache llama.cpp unifies on its own is unified only after fit has sized it.
   */
  private requestedContext(missing: IMissingEstimateInput[]): number | undefined {
    const { contextSize } = this.settings;

    if (contextSize === undefined) {
      missing.push(missingConfiguration(LlamaCppField.CONTEXT_SIZE));

      return undefined;
    }

    if (contextSize > 0) {
      return contextSize;
    }

    const contextLength = this.requiredMetadata('contextLength', missing);

    if (this.settings.splitsByTensor || this.settings.kvUnified) {
      return contextLength;
    }

    return contextLength === undefined ? undefined : contextLength * this.settings.slots;
  }

  private cacheTypeBytes(
    type: string | undefined,
    name: LlamaCppField,
    missing: IMissingEstimateInput[]
  ): number | undefined {
    const bytes = type === undefined ? undefined : CACHE_TYPE_BYTES.get(type);

    if (bytes === undefined) {
      missing.push(missingConfiguration(name));
    }

    return bytes;
  }

  private requiredMetadata(field: RequiredMetadata, missing: IMissingEstimateInput[]): number | undefined {
    const value = this.input.model[field];

    if (value === null || value <= 0) {
      missing.push(missingModelMetadata(field));

      return undefined;
    }

    return value;
  }

  private requiredConfiguration(
    value: number | undefined,
    name: LlamaCppField,
    missing: IMissingEstimateInput[]
  ): number | undefined {
    if (value === undefined) {
      missing.push(missingConfiguration(name));
    }

    return value;
  }
}
