import {
  BackendConfiguration,
  BackendDeclaration,
  HOST_DEVICE,
  configuredBoolean,
  configuredDevice,
  configuredNumber,
  configuredNumberList,
  configuredText,
  configuredTextList,
} from '../../configuration';
import { MIB } from '../../definition';
import { LlamaCppField } from './declaration';

const DEFAULT_SPLIT_MODE = 'layer';
const DEFAULT_LOAD_MODE = 'auto';
const DEFAULT_LAZY_MODE = 'auto';
const DEFAULT_PROMPT_CACHE_MIB = 8192;
const DEFAULT_CHECKPOINTS_PER_SLOT = 32;

/** What llama-server runs where no `--parallel` is passed, with a unified cache whatever `--kv-unified` says. */
const AUTO_SLOTS = 4;

const NO_SPLIT_MODE = 'none';
const TENSOR_SPLIT_MODE = 'tensor';
const FLASH_ATTENTION_OFF = 'off';

const NEXTN_SPECULATIVE_TYPE = 'draft-mtp';

/** A field that passes no flag reads as llama.cpp's own default for it. */
export class LlamaCppSettings {
  constructor(
    private readonly declaration: BackendDeclaration,
    private readonly configuration: BackendConfiguration
  ) {}

  get contextSize(): number | undefined {
    return this.number(LlamaCppField.CONTEXT_SIZE);
  }

  get ubatchSize(): number | undefined {
    return this.number(LlamaCppField.UBATCH_SIZE);
  }

  get parallel(): number | undefined {
    return this.number(LlamaCppField.PARALLEL);
  }

  get slots(): number {
    return this.parallel ?? AUTO_SLOTS;
  }

  get kvUnified(): boolean {
    return this.parallel === undefined || this.boolean(LlamaCppField.KV_UNIFIED) === true;
  }

  get swaFull(): boolean {
    return this.boolean(LlamaCppField.SWA_FULL) === true;
  }

  get kvOffloaded(): boolean {
    return this.boolean(LlamaCppField.NO_KV_OFFLOAD) !== true;
  }

  get projectorOffloaded(): boolean {
    return this.boolean(LlamaCppField.NO_MMPROJ_OFFLOAD) !== true;
  }

  get flashAttention(): boolean {
    return this.text(LlamaCppField.FLASH_ATTN) !== FLASH_ATTENTION_OFF;
  }

  get keyCacheType(): string | undefined {
    return this.text(LlamaCppField.CACHE_TYPE_K);
  }

  get valueCacheType(): string | undefined {
    return this.text(LlamaCppField.CACHE_TYPE_V);
  }

  get unsplit(): boolean {
    return this.splitMode === NO_SPLIT_MODE;
  }

  get splitsByLayer(): boolean {
    return this.splitMode === DEFAULT_SPLIT_MODE;
  }

  get splitsByTensor(): boolean {
    return this.splitMode === TENSOR_SPLIT_MODE;
  }

  get tensorSplit(): number[] {
    return this.numberList(LlamaCppField.TENSOR_SPLIT) ?? [];
  }

  get fitTargetBytes(): number | undefined {
    const target = this.number(LlamaCppField.FIT_TARGET);

    return target === undefined ? undefined : target * MIB;
  }

  get tensorOverrides(): string[] {
    return this.textList(LlamaCppField.TENSOR_OVERRIDES) ?? [];
  }

  get allExpertsOnCpu(): boolean {
    return this.boolean(LlamaCppField.CPU_MOE) === true;
  }

  get expertLayersOnCpu(): number {
    return this.number(LlamaCppField.CPU_MOE_LAYERS) ?? 0;
  }

  get expertsOnCpu(): boolean {
    return this.allExpertsOnCpu || this.expertLayersOnCpu > 0;
  }

  get ffnLayersOnCpu(): number {
    return this.number(LlamaCppField.CPU_FFN_LAYERS) ?? 0;
  }

  /** Whether llama.cpp computes expert or dense FFN weights on the CPU, which needs a compute buffer there. */
  get computesOnCpu(): boolean {
    return this.expertsOnCpu || this.ffnLayersOnCpu > 0;
  }

  /** `--cpu-moe`, `--n-cpu-moe` and `--n-cpu-ffn` are tensor overrides too, and any override turns off fit and pipelining. */
  get overridesTensors(): boolean {
    return this.tensorOverrides.length > 0 || this.computesOnCpu;
  }

  /** A position past the cards is refused before a launch, so it reads as unset. */
  projectorCard(cardCount: number): number | undefined {
    return this.card(LlamaCppField.PROJECTOR_DEVICE, cardCount);
  }

  draftCard(cardCount: number): number | undefined {
    return this.card(LlamaCppField.DRAFT_DEVICE, cardCount);
  }

  get draftInRam(): boolean {
    return configuredDevice(this.declaration, this.configuration, LlamaCppField.DRAFT_DEVICE) === HOST_DEVICE;
  }

  /** Counted wherever set, though llama.cpp allocates no cache where no layer keeps all its experts in RAM. */
  get moeCacheBytes(): number {
    return (this.number(LlamaCppField.MOE_CACHE) ?? 0) * MIB;
  }

  get loadMode(): string {
    return this.text(LlamaCppField.LOAD_MODE) ?? DEFAULT_LOAD_MODE;
  }

  get lazyMode(): string {
    return this.text(LlamaCppField.LAZY_MODE) ?? DEFAULT_LAZY_MODE;
  }

  get checkpointsPerSlot(): number {
    return this.number(LlamaCppField.CONTEXT_CHECKPOINTS) ?? DEFAULT_CHECKPOINTS_PER_SLOT;
  }

  get loadsNextn(): boolean {
    return this.text(LlamaCppField.SPECULATIVE_TYPE) === NEXTN_SPECULATIVE_TYPE;
  }

  /** A decision model turns its prompt cache off unless the operator set one. */
  promptCacheBytes(decides: boolean): number {
    const configured = this.number(LlamaCppField.PROMPT_CACHE);

    if (configured !== undefined) {
      return configured * MIB;
    }

    return decides ? 0 : DEFAULT_PROMPT_CACHE_MIB * MIB;
  }

  private get splitMode(): string {
    return this.text(LlamaCppField.SPLIT_MODE) ?? DEFAULT_SPLIT_MODE;
  }

  private card(name: LlamaCppField, cardCount: number): number | undefined {
    const position = configuredDevice(this.declaration, this.configuration, name);

    return typeof position === 'number' && position < cardCount ? position : undefined;
  }

  private number(name: LlamaCppField): number | undefined {
    return configuredNumber(this.declaration, this.configuration, name);
  }

  private boolean(name: LlamaCppField): boolean | undefined {
    return configuredBoolean(this.declaration, this.configuration, name);
  }

  private text(name: LlamaCppField): string | undefined {
    return configuredText(this.declaration, this.configuration, name);
  }

  private numberList(name: LlamaCppField): number[] | undefined {
    return configuredNumberList(this.declaration, this.configuration, name);
  }

  private textList(name: LlamaCppField): string[] | undefined {
    return configuredTextList(this.declaration, this.configuration, name);
  }
}
