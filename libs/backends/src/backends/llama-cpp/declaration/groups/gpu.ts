import { BackendField, BackendFieldType, BackendGroup } from '../../../../configuration';
import { LlamaCppField } from '../names';

const GROUP = 'gpu';

const FITTING = 'fitting';
const MOE_CACHE = 'moeCache';
const MULTIPLE_GPUS = 'multipleGpus';
const TENSOR_OVERRIDES = 'tensorOverrides';

export const gpuGroup: BackendGroup = {
  group: GROUP,
  label: 'GPU offload',
  headings: [
    {
      heading: FITTING,
      label: 'Fitting and layers in RAM',
      description: 'Layers kept in RAM turn automatic fitting off.',
    },
    {
      heading: MOE_CACHE,
      label: 'MoE cache',
      description: 'These settings take effect only with expert layers kept in RAM.',
    },
    {
      heading: MULTIPLE_GPUS,
      label: 'Multiple GPUs',
      description:
        'These settings take effect only with several GPUs selected. Placement sets their order; the first is the main GPU.',
    },
    { heading: TENSOR_OVERRIDES, label: 'Tensor overrides' },
  ],
};

export const gpuFields: BackendField[] = [
  {
    name: LlamaCppField.FIT_TARGET,
    flag: '--fit-target',
    aliases: ['-fitt'],
    label: 'Fit target (MiB)',
    description:
      "VRAM left free per GPU, in MiB, replacing the node's headroom. Takes effect only with automatic fitting. Tensor mode, multi-GPU tensor splits, tensor overrides, or expert or FFN layers on the CPU disable fitting.",
    group: GROUP,
    heading: FITTING,
    type: BackendFieldType.INTEGER,
    min: 0,
  },
  {
    name: LlamaCppField.CPU_MOE_LAYERS,
    flag: '--n-cpu-moe',
    aliases: ['-ncmoe'],
    label: 'Expert layers on the CPU',
    description:
      'Keep this many expert layers in RAM, starting from the first. Takes effect only with a mixture-of-experts model.',
    group: GROUP,
    heading: FITTING,
    type: BackendFieldType.INTEGER,
    min: 0,
  },
  {
    name: LlamaCppField.CPU_MOE,
    flag: '--cpu-moe',
    aliases: ['-cmoe'],
    label: 'All expert layers on the CPU',
    description:
      'Keep all experts in RAM to free VRAM, but reduce speed. Takes effect only with a mixture-of-experts model.',
    group: GROUP,
    heading: FITTING,
    type: BackendFieldType.BOOLEAN,
  },
  {
    name: LlamaCppField.CPU_FFN_LAYERS,
    flag: '--n-cpu-ffn',
    aliases: ['-ncffn'],
    label: 'FFN layers on the CPU',
    description:
      "Keep this many layers' dense feed-forward weights in RAM, starting from the first. Frees VRAM but reduces speed and disables fitting. Takes effect only with a dense model.",
    group: GROUP,
    heading: FITTING,
    type: BackendFieldType.INTEGER,
    min: 0,
  },

  {
    name: LlamaCppField.MOE_CACHE,
    flag: '--moe-cache-mib',
    label: 'MoE cache (MiB)',
    description: 'VRAM cache in MiB to speed up experts kept in RAM. Tensor mode refuses it.',
    group: GROUP,
    heading: MOE_CACHE,
    type: BackendFieldType.INTEGER,
    min: 0,
  },
  {
    name: 'moeCacheCpuShare',
    flag: '--moe-cache-cpu-share',
    label: 'MoE cache CPU share',
    description: 'CPU share of MoE cache misses, from 0 to 1. Takes effect only with MoE cache (MiB) above 0.',
    group: GROUP,
    heading: MOE_CACHE,
    type: BackendFieldType.NUMBER,
    min: 0,
    max: 1,
  },

  {
    name: LlamaCppField.SPLIT_MODE,
    flag: '--split-mode',
    aliases: ['-sm'],
    label: 'Split mode',
    description:
      'Tensor mode is experimental, requires flash attention and the whole model in VRAM, and disables fitting. It splits equally unless Tensor split is set.',
    group: GROUP,
    heading: MULTIPLE_GPUS,
    type: BackendFieldType.CHOICE,
    choices: ['none', 'layer', 'tensor'],
  },
  {
    name: LlamaCppField.TENSOR_SPLIT,
    flag: '--tensor-split',
    aliases: ['-ts'],
    label: 'Tensor split',
    description: 'Model proportions per GPU, in device order. Takes effect only with Split mode other than none.',
    group: GROUP,
    heading: MULTIPLE_GPUS,
    type: BackendFieldType.NUMBER_LIST,
    min: 0,
  },

  // Stays after the layer fields: llama.cpp places a tensor by the first pattern matching it, in the order passed.
  {
    name: LlamaCppField.TENSOR_OVERRIDES,
    flag: '--override-tensor',
    aliases: ['-ot'],
    label: 'Tensor overrides',
    description: 'Place tensors by pattern=device, such as token_embd.weight=CPU. CPU keeps them in RAM.',
    group: GROUP,
    heading: TENSOR_OVERRIDES,
    type: BackendFieldType.TEXT_LIST,
  },
];
