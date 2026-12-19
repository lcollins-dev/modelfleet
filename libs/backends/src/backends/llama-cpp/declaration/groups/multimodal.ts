import { BackendField, BackendFieldType, BackendGroup } from '../../../../configuration';
import { ModelType } from '../../../../model';
import { LlamaCppField } from '../names';

const GROUP = 'multimodal';

const PROJECTOR = 'projector';
const IMAGES = 'images';
const SPEECH = 'speech';

export const multimodalGroup: BackendGroup = {
  group: GROUP,
  label: 'Multimodal',
  headings: [
    { heading: PROJECTOR, label: 'Projector' },
    {
      heading: IMAGES,
      label: 'Images',
      description:
        'These settings take effect only with a Projector for a vision model that uses dynamic image resolution.',
    },
    {
      heading: SPEECH,
      label: 'Speech',
      description: 'These settings take effect only with a Projector that speaks.',
    },
  ],
};

export const multimodalFields: BackendField[] = [
  {
    name: LlamaCppField.PROJECTOR,
    flag: '--mmproj',
    aliases: ['-mm'],
    label: 'Projector',
    description: 'Use the projector published with the model. Every node this deployment runs on must have it.',
    group: GROUP,
    heading: PROJECTOR,
    type: BackendFieldType.MODEL_REFERENCE,
    modelType: ModelType.PROJECTOR,
  },
  // Stays before the RAM switch: llama.cpp reads flags in order, and `--mmproj-device` turns projector offload back on.
  {
    name: LlamaCppField.PROJECTOR_DEVICE,
    flag: '--mmproj-device',
    aliases: ['-mmdev'],
    label: 'Projector GPU',
    description:
      'GPU numbered from 0 in placement order. Takes effect only with a Projector chosen and Keep the projector off the GPU off.',
    group: GROUP,
    heading: PROJECTOR,
    type: BackendFieldType.DEVICE,
  },
  {
    name: LlamaCppField.NO_MMPROJ_OFFLOAD,
    flag: '--no-mmproj-offload',
    aliases: ['--mmproj-offload'],
    label: 'Keep the projector off the GPU',
    description: 'Use RAM to free VRAM, but slow media processing. Takes effect only with a Projector chosen.',
    group: GROUP,
    heading: PROJECTOR,
    type: BackendFieldType.BOOLEAN,
  },
  {
    name: 'mediaAllowPrivateUrls',
    flag: '--media-allow-private-urls',
    label: 'Fetch media from private addresses',
    description:
      'Allow media links to local or private addresses. Off by default to block access to hosts on your network. Takes effect only with a Projector chosen.',
    group: GROUP,
    heading: PROJECTOR,
    type: BackendFieldType.BOOLEAN,
  },

  {
    name: 'imageMinTokens',
    flag: '--image-min-tokens',
    label: 'Minimum image tokens',
    description: 'Minimum tokens per image.',
    group: GROUP,
    heading: IMAGES,
    type: BackendFieldType.INTEGER,
    min: 1,
  },
  {
    name: 'imageMaxTokens',
    flag: '--image-max-tokens',
    label: 'Maximum image tokens',
    description:
      'Maximum tokens per image. Higher values help read fine text but use more context and VRAM that the estimate does not count.',
    group: GROUP,
    heading: IMAGES,
    type: BackendFieldType.INTEGER,
    min: 1,
  },

  {
    name: 'ttsVoice',
    flag: '--tts-voice',
    label: 'Default voice',
    description: 'Voice for requests that name none; available voices depend on the model.',
    group: GROUP,
    heading: SPEECH,
    type: BackendFieldType.TEXT,
    minLength: 1,
  },
  {
    name: 'ttsLang',
    flag: '--tts-lang',
    label: 'Default speech language',
    description: 'Language for requests that name none, as an ISO 639-1 code.',
    group: GROUP,
    heading: SPEECH,
    type: BackendFieldType.TEXT,
    minLength: 1,
  },
];
