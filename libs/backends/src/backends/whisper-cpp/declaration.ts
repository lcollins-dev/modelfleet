import { BackendField, BackendFieldType, CONFIGURATION_SCHEMA_VERSION, BackendDeclaration } from '../../configuration';
import { ModelFormat } from '../../model';

const DECODING = 'decoding';
const VAD = 'vad';
const CPU = 'cpu';

const SEGMENTS = 'segments';
const PERFORMANCE = 'performance';

const fields: BackendField[] = [
  {
    name: 'language',
    flag: '--language',
    aliases: ['-l'],
    label: 'Language',
    description: 'Spoken language code, or auto to detect it. Requests can override this.',
    group: DECODING,
    type: BackendFieldType.TEXT,
    default: 'auto',
    minLength: 1,
  },
  {
    name: 'beamSize',
    flag: '--beam-size',
    aliases: ['-bs'],
    label: 'Beam size',
    description: 'Beams searched per step, up to 8. More beams use more VRAM.',
    group: DECODING,
    type: BackendFieldType.INTEGER,
    min: 1,
    max: 8,
  },
  {
    name: 'bestOf',
    flag: '--best-of',
    aliases: ['-bo'],
    label: 'Best of',
    description: 'Candidates sampled when temperature exceeds zero, up to 8. More candidates use more VRAM.',
    group: DECODING,
    type: BackendFieldType.INTEGER,
    min: 1,
    max: 8,
  },
  {
    name: 'prompt',
    flag: '--prompt',
    label: 'Initial prompt',
    description: 'Text to guide transcription. Requests can override this.',
    group: DECODING,
    type: BackendFieldType.TEXT,
    minLength: 1,
  },
  {
    name: 'carryInitialPrompt',
    flag: '--carry-initial-prompt',
    label: 'Carry initial prompt',
    description: 'Apply the prompt to every 30-second audio window. Takes effect only with Initial prompt set.',
    group: DECODING,
    type: BackendFieldType.BOOLEAN,
  },
  {
    name: 'maxLen',
    flag: '--max-len',
    aliases: ['-ml'],
    label: 'Maximum segment length',
    description: 'Maximum characters per segment.',
    group: DECODING,
    heading: SEGMENTS,
    type: BackendFieldType.INTEGER,
    min: 1,
  },
  {
    name: 'splitOnWord',
    flag: '--split-on-word',
    aliases: ['-sow'],
    label: 'Split on word',
    description: 'Break segments between words. Takes effect only with Maximum segment length set.',
    group: DECODING,
    heading: SEGMENTS,
    type: BackendFieldType.BOOLEAN,
  },
  {
    name: 'suppressNst',
    flag: '--suppress-nst',
    aliases: ['-sns'],
    label: 'Suppress non-speech tokens',
    description: 'Drop tokens that describe sounds rather than speech.',
    group: DECODING,
    heading: SEGMENTS,
    type: BackendFieldType.BOOLEAN,
  },
  {
    name: 'flashAttn',
    flag: '--flash-attn',
    offFlag: '--no-flash-attn',
    aliases: ['-fa', '-nfa'],
    label: 'Flash attention',
    description: 'Use flash attention kernels.',
    group: DECODING,
    heading: PERFORMANCE,
    type: BackendFieldType.BOOLEAN,
  },

  {
    name: 'vad',
    flag: '--vad',
    label: 'Voice activity detection',
    description: 'Skip silence to reduce invented text. Requests can override this.',
    group: VAD,
    type: BackendFieldType.BOOLEAN,
  },
  {
    name: 'vadThreshold',
    flag: '--vad-threshold',
    aliases: ['-vt'],
    label: 'Speech threshold',
    description:
      'Speech probability cutoff, from 0 to 1. Raise it to skip more noise. Takes effect only with Voice activity detection on, here or in the request.',
    group: VAD,
    type: BackendFieldType.NUMBER,
    min: 0,
    max: 1,
  },
  {
    name: 'vadMinSilenceDurationMs',
    flag: '--vad-min-silence-duration-ms',
    aliases: ['-vsd'],
    label: 'Minimum silence (ms)',
    description:
      'Shortest pause that splits speech, in milliseconds. Takes effect only with Voice activity detection on, here or in the request.',
    group: VAD,
    type: BackendFieldType.INTEGER,
    min: 0,
  },

  {
    name: 'threads',
    flag: '--threads',
    aliases: ['-t'],
    label: 'Threads',
    description: 'Threads for computation.',
    group: CPU,
    type: BackendFieldType.INTEGER,
    min: 1,
  },
];

export const whisperCppDeclaration: BackendDeclaration = {
  schemaVersion: CONFIGURATION_SCHEMA_VERSION,
  formats: [ModelFormat.GGML],
  groups: [
    {
      group: DECODING,
      label: 'Decoding',
      headings: [
        { heading: SEGMENTS, label: 'Segments' },
        { heading: PERFORMANCE, label: 'Performance' },
      ],
    },
    { group: VAD, label: 'Voice activity detection' },
    { group: CPU, label: 'CPU' },
  ],
  fields,
};
