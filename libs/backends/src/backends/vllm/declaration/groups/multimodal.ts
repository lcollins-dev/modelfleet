import { BackendField, BackendFieldType, BackendGroup } from '../../../../configuration';

const GROUP = 'multimodal';

const PROCESSING = 'processing';
const REQUESTS = 'requests';

const MEDIA_CONDITION = 'Takes effect only with a model that reads images, audio or video, and Text only off.';

export const multimodalGroup: BackendGroup = {
  group: GROUP,
  label: 'Multimodal',
  headings: [
    { heading: PROCESSING, label: 'Encoder and processor', description: MEDIA_CONDITION },
    { heading: REQUESTS, label: 'Media in requests', description: MEDIA_CONDITION },
  ],
};

export const multimodalFields: BackendField[] = [
  {
    name: 'languageModelOnly',
    flag: '--language-model-only',
    aliases: ['--no-language-model-only'],
    label: 'Text only',
    description: 'Serve only text to use less memory.',
    group: GROUP,
    type: BackendFieldType.BOOLEAN,
  },

  {
    name: 'mmEncoderTpMode',
    flag: '--mm-encoder-tp-mode',
    label: 'Encoder parallel mode',
    description:
      'Weights splits the encoder; data copies it to each GPU for speed but uses more memory. Takes effect only with more than one GPU in each pipeline stage.',
    group: GROUP,
    heading: PROCESSING,
    type: BackendFieldType.CHOICE,
    choices: ['weights', 'data'],
  },
  {
    name: 'mmProcessorCacheGb',
    flag: '--mm-processor-cache-gb',
    label: 'Media cache (GiB)',
    description: 'Processed media cache in GiB. Uses twice this amount of RAM. 0 disables it.',
    group: GROUP,
    heading: PROCESSING,
    type: BackendFieldType.NUMBER,
    min: 0,
  },
  {
    name: 'mmProcessorKwargs',
    flag: '--mm-processor-kwargs',
    label: 'Processor arguments',
    description:
      'Media processor options as JSON, such as {"num_crops": 4}. Some change tokens per image; follow the model card.',
    group: GROUP,
    heading: PROCESSING,
    type: BackendFieldType.TEXT,
    minLength: 1,
  },

  {
    name: 'limitMmPerPrompt',
    flag: '--limit-mm-per-prompt',
    label: 'Media per prompt',
    description:
      'Media limits per prompt as JSON, such as {"image": 4, "video": 0}. Lower limits leave more memory for cache; 0 skips that type.',
    group: GROUP,
    heading: REQUESTS,
    type: BackendFieldType.TEXT,
    minLength: 1,
  },
  {
    name: 'mediaIoKwargs',
    flag: '--media-io-kwargs',
    label: 'Media loading arguments',
    description: 'Media loading options as JSON, such as {"video": {"num_frames": 40}}.',
    group: GROUP,
    heading: REQUESTS,
    type: BackendFieldType.TEXT,
    minLength: 1,
  },
];
