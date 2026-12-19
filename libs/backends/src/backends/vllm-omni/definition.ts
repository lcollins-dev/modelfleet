import { BackendId } from '../../backend-id';
import { START_TIMEOUT_FIELD } from '../../configuration';
import {
  BackendOperation,
  DEFINITION_FORMAT_VERSION,
  DevicePresentation,
  GIB,
  ArchitectureStages,
  BackendDefinition,
  BackendImages,
  PlatformFields,
  ProbeMethod,
  StreamDialect,
  VramLaunchKind,
  VramSource,
} from '../../definition';
import { VLLM_BASE_ENVIRONMENT, VLLM_SERVER_PLATFORM } from '../vllm/definition';
import { ENFORCE_EAGER_FIELD, GPU_MEMORY_GIB_FIELD, vllmOmniDeclaration } from './declaration';

const SHARED_MEMORY_BYTES = GIB;

/** Bump only after regenerating the definition's stage table from the new image's deploy configs. */
const IMAGES: BackendImages = { cuda: 'vllm/vllm-omni:v0.34.0' };

/** Each stage may take up to 300 seconds to start, and it compiles before it serves. */
const START_TIMEOUT_SECONDS = 900;

/** Transcribed from the image's own default deploy configs, so it is regenerated with every image bump. */
const STAGES: ArchitectureStages[] = [
  { architecture: 'arktts', shares: [0.2, 0.1] },
  { architecture: 'audex_s2s', shares: [0.5, 0.25] },
  { architecture: 'audex_thinker_only', shares: [0.7] },
  { architecture: 'audex_tta', shares: [0.4, 0.25] },
  { architecture: 'audex_tts', shares: [0.4, 0.25] },
  { architecture: 'auk', shares: [0.45, 0.35] },
  { architecture: 'aura_omni', shares: [0.1, 0.4, 0.2, 0.2] },
  { architecture: 'breeze', shares: [0.65, 0.15] },
  { architecture: 'cosyvoice3', shares: [0.4, 0.2] },
  { architecture: 'covo_audio', shares: [0.5, 0.2] },
  { architecture: 'fish_qwen3_omni', shares: [0.6, 0.1] },
  { architecture: 'gepard', shares: [0.3] },
  { architecture: 'glm_tts', shares: [0.55, 0.25] },
  { architecture: 'higgs_audio_v2', shares: [0.6, 0.25] },
  { architecture: 'higgs_multimodal_qwen3', shares: [0.6, 0.25] },
  { architecture: 'indextts2', shares: [0.4, 0.4] },
  { architecture: 'indextts2_5', shares: [0.4, 0.4] },
  { architecture: 'joyai_vl_interaction', shares: [0.5, 0.2, 0.2] },
  { architecture: 'joyai_vl_interaction_asr', shares: [0.11, 0.4, 0.2, 0.2] },
  { architecture: 'lingv3_tts', shares: [0.85] },
  { architecture: 'mammoth_moda2', shares: [0.5, 0.3] },
  { architecture: 'mammoth_moda2_ar', shares: [0.5] },
  { architecture: 'mimo_audio', shares: [0.5, 0.3] },
  { architecture: 'ming3_audio_tts', shares: [0.4] },
  { architecture: 'ming3_tts', shares: [0.85] },
  { architecture: 'ming_flash_omni_tts', shares: [0.8] },
  { architecture: 'ming_tts', shares: [0.45, 0.25] },
  { architecture: 'ming_tts_moe', shares: [0.6, 0.25] },
  { architecture: 'minimax_music3', shares: [0.6, 0.2] },
  { architecture: 'moss_tts_delay', shares: [0.85, 0.12] },
  { architecture: 'moss_tts_local', shares: [0.6, 0.3] },
  { architecture: 'moss_tts_nano', shares: [0.3] },
  { architecture: 'moss_tts_realtime', shares: [0.6, 0.12] },
  { architecture: 'nemotron_labs_audex', shares: [0.4, 0.25] },
  { architecture: 'nemotron_labs_voicechat', shares: [0.62, 0.12, 0.06] },
  { architecture: 'nemotron_voicechat', shares: [0.62, 0.12, 0.06] },
  { architecture: 'qwen3_tts', shares: [0.3, 0.3] },
  { architecture: 'qwen3_tts_fused', shares: [0.5] },
  { architecture: 'voxcpm2', shares: [0.9] },
  { architecture: 'voxtral_tts', shares: [0.8, 0.1] },
  { architecture: 'yue2', shares: [0.7] },
];

export const vllmOmniDefinition: BackendDefinition = new PlatformFields({
  id: BackendId.VLLM_OMNI,
  formatVersion: DEFINITION_FORMAT_VERSION,

  images: IMAGES,

  // The image clears vLLM's entrypoint.
  entrypoint: ['vllm', 'serve'],

  argv: [
    ['{{model_path}}'],
    ['--omni'],
    ['--served-model-name', '{{served_model}}'],
    ['--host', '0.0.0.0'],
    ['--port', '{{port}}'],

    // vLLM-Omni otherwise abandons the pipeline's start at 600 seconds, whatever the start timeout allows.
    ['--init-timeout', `{{param.${START_TIMEOUT_FIELD}}}`],
  ],

  launchModeArgv: {},
  taskArgv: {},

  environment: VLLM_BASE_ENVIRONMENT,

  port: 8000,
  modelMount: '/models',

  container: {
    // Every stage of the bundled pipelines runs on the first card the container sees.
    multiDevice: false,
    cpuOffload: false,
    devicePresentation: DevicePresentation.DEVICE_REQUEST,
    stopGraceSeconds: 30,
    sharedMemoryBytes: SHARED_MEMORY_BYTES,
  },

  // It listens once every stage is up.
  readiness: {
    probe: { method: ProbeMethod.GET, path: '/health', passStatuses: [200] },
  },

  platform: {
    ...VLLM_SERVER_PLATFORM,
    startTimeoutSeconds: START_TIMEOUT_SECONDS,
    extraFlagsNote:
      'A setting of one stage, such as --max-num-seqs, goes in --stage-overrides as JSON keyed by stage id, since a ' +
      'pipeline of several stages refuses it as a flag. A --stage-overrides entry replaces the one GPU memory and ' +
      'Eager mode write, so give each stage its gpu_memory_utilization there too.',
  },

  declaration: vllmOmniDeclaration,

  operations: {
    [BackendOperation.SPEECH]: {
      path: '/v1/audio/speech',
      responseFormats: ['wav', 'pcm', 'flac', 'mp3', 'opus'],
      streaming: StreamDialect.OPENAI,
      voices: { path: '/v1/audio/voices', list: 'voices' },
    },
  },

  // `model_type` picks the entry.
  vram: {
    estimate: { source: VramSource.SIZE, gibField: GPU_MEMORY_GIB_FIELD },
    launch: {
      kind: VramLaunchKind.STAGE_SHARES,
      flag: '--stage-overrides',
      shareKey: 'gpu_memory_utilization',
      stageFields: [{ field: ENFORCE_EAGER_FIELD, key: 'enforce_eager' }],
      architectures: STAGES,
    },
  },
}).completed();
