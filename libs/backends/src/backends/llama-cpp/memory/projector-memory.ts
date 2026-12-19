import { MIB } from '../../../definition';
import { ProjectorModality } from '../../../model';
import { IEstimatedCompanion, IVramEstimateInput } from '../../../runtime/memory/estimate';
import { LlamaCppField } from '../declaration';
import { LlamaCppSettings } from '../settings';

interface IProjectorCompute {
  flash: number;
  noFlash: number;
}

/**
 * MiB of compute buffer by projector type, the largest of the published files measured with llama.cpp v1.1.1's CUDA
 * build. llama-server logs the figure at `-lv 5`, as what it adds to the fit target less the file's weights.
 */
const COMPUTE_MIB = new Map<string, IProjectorCompute>([
  ['deepseek41v', { flash: 98, noFlash: 393 }],
  ['deepseek4v', { flash: 98, noFlash: 393 }],
  ['deepseekocr', { flash: 1214, noFlash: 1609 }],
  ['dots3note_a', { flash: 556, noFlash: 6929 }],
  ['dots3note_v', { flash: 556, noFlash: 6929 }],
  ['dots_ocr', { flash: 528, noFlash: 3646 }],
  ['gemma3', { flash: 122, noFlash: 1133 }],
  ['gemma4a', { flash: 146, noFlash: 280 }],
  ['gemma4ua', { flash: 160, noFlash: 160 }],
  ['gemma4uv', { flash: 160, noFlash: 160 }],
  ['gemma4v', { flash: 151, noFlash: 382 }],
  ['glm4v', { flash: 516, noFlash: 4624 }],
  ['glm5v', { flash: 482, noFlash: 4624 }],
  ['higgs_audio', { flash: 7, noFlash: 7 }],
  ['hunyuanvl', { flash: 134, noFlash: 1109 }],
  ['idefics3', { flash: 22, noFlash: 60 }],
  ['inkling2v', { flash: 99, noFlash: 1108 }],
  ['internvl', { flash: 31, noFlash: 83 }],
  ['kimivl', { flash: 35, noFlash: 89 }],
  ['lfm2', { flash: 31, noFlash: 83 }],
  ['lfm2a', { flash: 160, noFlash: 160 }],
  ['lfm3a', { flash: 216, noFlash: 216 }],
  ['lfm3vl', { flash: 379, noFlash: 4536 }],
  ['lightonocr', { flash: 65, noFlash: 87 }],
  ['llama4', { flash: 38, noFlash: 38 }],
  ['magevl', { flash: 306, noFlash: 4662 }],
  ['mimo_audio', { flash: 773, noFlash: 9299 }],
  ['mimovl', { flash: 773, noFlash: 9299 }],
  ['minicpmv4_6', { flash: 35, noFlash: 89 }],
  ['mlp', { flash: 31, noFlash: 47 }],
  ['moshi', { flash: 17, noFlash: 17 }],
  ['muse-glimmer', { flash: 230, noFlash: 1218 }],
  ['muse-spark-audio', { flash: 233, noFlash: 1221 }],
  ['nemotron_omni', { flash: 36, noFlash: 101 }],
  ['nemotron_v2_vl', { flash: 359, noFlash: 359 }],
  ['parakeet', { flash: 359, noFlash: 359 }],
  ['pixtral', { flash: 91, noFlash: 107 }],
  ['qwen2.5o', { flash: 575, noFlash: 4876 }],
  ['qwen2.5vl_merger', { flash: 574, noFlash: 4872 }],
  ['qwen2vl_merger', { flash: 268, noFlash: 4599 }],
  ['qwen3a', { flash: 554, noFlash: 554 }],
  ['qwen3vl_merger', { flash: 360, noFlash: 4770 }],
  ['resampler', { flash: 63, noFlash: 85 }],
  ['ultravox', { flash: 52, noFlash: 201 }],
  ['vibevoice_asr', { flash: 891, noFlash: 891 }],
  ['voxtral', { flash: 52, noFlash: 201 }],
  ['voxtral_rt', { flash: 587, noFlash: 640 }],
]);

/** MiB a codec's file takes with its speaker encoder, measured the same way. Flash attention leaves Qwen3-TTS's alone. */
const CODEC_MIB = new Map<string, number>([
  ['chatterbox', 130],
  ['fish_s2_gen', 730],
  ['lfm3a_gen', 216],
  ['qwen3tts_gen', 875],
  ['voxcpm2_gen', 152],
  ['zonos3_gen', 172],
]);

const UNLISTED_CODEC_MIB = Math.max(...CODEC_MIB.values());

/** For a type the table lacks, and for a scan that predates the types. */
const UNLISTED_COMPUTE: IProjectorCompute = { flash: 256, noFlash: 256 };

/** llama.cpp puts a projector whole on one card, the first unless one is named, or whole in RAM. */
export class ProjectorMemory {
  readonly weightsBytes: number;
  readonly computeBytes: number;
  readonly onCard: boolean;
  readonly card: number;
  readonly speaks: boolean;

  constructor(input: IVramEstimateInput, settings: LlamaCppSettings) {
    const projectors = input.companions.filter(companion => companion.field === LlamaCppField.PROJECTOR);
    const flashAttention = settings.flashAttention;

    this.weightsBytes = projectors.reduce((total, projector) => total + projector.sizeBytes, 0);
    this.computeBytes = projectors.reduce(
      (total, projector) => total + this.computeMib(projector, flashAttention) * MIB,
      0
    );
    this.onCard = settings.projectorOffloaded && input.deviceCount > 0;
    this.card = settings.projectorCard(input.deviceCount) ?? 0;
    this.speaks = projectors.some(projector => this.speaksFrom(projector));
  }

  private speaksFrom(projector: IEstimatedCompanion): boolean {
    return projector.modalities?.includes(ProjectorModality.SPEECH) === true;
  }

  /** The encoders and codec in one file share a buffer, so the largest one sizes it. */
  private computeMib(projector: IEstimatedCompanion, flashAttention: boolean): number {
    const types = projector.metadata?.projectorTypes;

    if (this.speaksFrom(projector)) {
      return this.speakingMib(types ?? [], flashAttention);
    }

    const encoders = types?.map(type => COMPUTE_MIB.get(type) ?? UNLISTED_COMPUTE) ?? [UNLISTED_COMPUTE];

    return Math.max(0, ...encoders.map(compute => (flashAttention ? compute.flash : compute.noFlash)));
  }

  private speakingMib(types: readonly string[], flashAttention: boolean): number {
    const codec = types.map(type => CODEC_MIB.get(type)).find(mib => mib !== undefined) ?? UNLISTED_CODEC_MIB;
    const encoders = types.flatMap(type => COMPUTE_MIB.get(type) ?? []);

    return Math.max(codec, ...encoders.map(compute => (flashAttention ? compute.flash : compute.noFlash)));
  }
}
