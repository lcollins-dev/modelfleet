import { IComputedVramEstimate, IVramEstimate, IVramEstimateInput } from '../../../runtime/memory/estimate';
import { IVramSizing, VramSizingHook } from '../../../runtime/memory/sizing';
import { LlamaCppSettings } from '../settings';
import { ICardBoundBytes, LlamaCppEstimate } from './estimate';

const TENSOR_REFUSAL_REASON = 'Tensor mode requires the whole model in VRAM';
const FIT_OFF_REASON = 'A tensor split or tensor override turns off automatic fitting, so layers cannot spill to RAM';

export const llamaCppSizeVram: VramSizingHook = (input, declaration) =>
  new LlamaCppSizing(input, new LlamaCppSettings(declaration, input.configuration)).vramSizing();

class LlamaCppSizing {
  private readonly estimate: LlamaCppEstimate;
  private readonly split: number[];

  constructor(
    private readonly input: IVramEstimateInput,
    private readonly settings: LlamaCppSettings
  ) {
    this.estimate = new LlamaCppEstimate(input, settings);

    const configured = settings.tensorSplit;

    this.split = input.devices.map((_, card) => configured[card] ?? 0);
  }

  vramSizing(): IVramSizing {
    const sizing = this.placedSizing();
    const headroomBytes = this.fitTargetBytes();

    return headroomBytes === undefined ? sizing : { ...sizing, headroomBytes };
  }

  private get splitTotal(): number {
    return this.totalOf(this.split);
  }

  /** llama.cpp holds a `none` launch to one device, and applies a split only across several. */
  private get fitOff(): boolean {
    const splitApplies = !this.settings.unsplit && this.input.devices.length > 1 && this.splitTotal > 0;

    return this.settings.splitsByTensor || splitApplies || this.settings.overridesTensors;
  }

  private fitTargetBytes(): number | undefined {
    const target = this.settings.fitTargetBytes;

    return target === undefined || this.fitOff ? undefined : target;
  }

  private placedSizing(): IVramSizing {
    const estimate = this.estimate.vramEstimate();
    const { split, splitTotal } = this;

    if (this.settings.unsplit) {
      return { estimate, cardShares: this.unsplitShares(estimate), ...this.spill() };
    }

    if (this.settings.splitsByTensor) {
      return this.tensorSizing(estimate, splitTotal > 0 ? split : this.input.devices.map(() => 1));
    }

    // llama.cpp reads a split with nothing in it as no split.
    if (!this.settings.splitsByLayer || splitTotal <= 0) {
      return { estimate, cardShares: null, ...this.spill(), balancedOnFreeMemory: true };
    }

    if (!estimate.computed) {
      return { estimate, cardShares: split, ...this.spill() };
    }

    return {
      estimate,
      cardShares: this.dividedShares(estimate, split, 0),
      ...this.spill(),
    };
  }

  /** A CPU pin permits RAM offload only when llama.cpp's automatic fitting is enabled. */
  private spill(): Pick<IVramSizing, 'cardsOnlyReason' | 'balancedOnFreeMemory'> {
    if (this.input.cpuPinned !== true) {
      return {};
    }

    return this.fitOff ? { cardsOnlyReason: FIT_OFF_REASON } : { balancedOnFreeMemory: true };
  }

  private tensorSizing(estimate: IVramEstimate, split: number[]): IVramSizing {
    if (!estimate.computed) {
      return { estimate, cardShares: split, cardsOnlyReason: TENSOR_REFUSAL_REASON };
    }

    return {
      estimate,
      cardShares: this.dividedShares(estimate, split, this.estimate.mirroredBytes()),
      cardsOnlyReason: TENSOR_REFUSAL_REASON,
    };
  }

  /** The model takes the first card, and only what is named for another card goes there. */
  private unsplitShares(estimate: IVramEstimate): number[] {
    const elsewhere = estimate.computed ? this.estimate.cardBoundBytes().filter(entry => entry.card !== 0) : [];

    if (!estimate.computed || elsewhere.length === 0) {
      return this.split.map((_, card) => (card === 0 ? 1 : 0));
    }

    const elsewhereBytes = elsewhere.reduce((total, entry) => total + entry.bytes, 0);

    return this.split.map(
      (_, card) => (card === 0 ? estimate.totalBytes - elsewhereBytes : 0) + this.boundOn(elsewhere, card)
    );
  }

  private dividedShares(estimate: IComputedVramEstimate, split: number[], mirrored: number): number[] {
    const bound = this.estimate.cardBoundBytes();
    const boundBytes = bound.reduce((total, entry) => total + entry.bytes, 0);
    const boundOverheadBytes = bound.reduce((total, entry) => total + entry.overheadBytes, 0);

    const equal = estimate.overheadBytes - boundOverheadBytes + mirrored;
    const shared = estimate.totalBytes - equal - boundBytes;
    const splitTotal = this.totalOf(split);

    return split.map((share, card) =>
      Math.round(equal / this.input.devices.length + (shared * share) / splitTotal + this.boundOn(bound, card))
    );
  }

  private boundOn(bound: readonly ICardBoundBytes[], card: number): number {
    return bound.filter(entry => entry.card === card).reduce((total, entry) => total + entry.bytes, 0);
  }

  private totalOf(split: number[]): number {
    return split.reduce((sum, share) => sum + share, 0);
  }
}
