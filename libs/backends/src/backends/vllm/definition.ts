import { BackendId } from '../../backend-id';
import { FlagSpelling, START_TIMEOUT_FIELD } from '../../configuration';
import {
  ArgumentGroup,
  BackendOperation,
  DEFINITION_FORMAT_VERSION,
  DevicePresentation,
  GIB,
  BackendDefinition,
  BackendImages,
  PlatformFields,
  PlatformSettings,
  ProbeMethod,
  RefusedFlag,
  StreamDialect,
  VramSource,
} from '../../definition';
import { ModelTask } from '../../model';
import { VllmField, vllmDeclaration } from './declaration';

const IMAGES: BackendImages = { cuda: 'vllm/vllm-openai:v0.35.0' };

// A missing tokenizer or processor fails the launch rather than downloading behind the catalogue.
export const VLLM_BASE_ENVIRONMENT: Readonly<Record<string, string>> = {
  HF_HUB_OFFLINE: '1',
  VLLM_NO_USAGE_STATS: '1',
  DO_NOT_TRACK: '1',

  // In MiB, matching the gateway's default upload limit.
  VLLM_MAX_AUDIO_CLIP_FILESIZE_MB: '50',
};

const SERVER_REFUSED_FLAGS: RefusedFlag[] = [
  // Argv passes the model positionally, since Modelfleet chooses it, and a second one fails the launch.
  { flag: '--model' },

  // A config file can set any flag, past every refusal here.
  { flag: '--config' },

  // The relay sends no key and speaks plain HTTP to the port, while `/health` stays open, so the probe passes and
  // every request fails.
  { flag: '--api-key' },
  { flag: '--ssl-keyfile' },
  { flag: '--ssl-certfile' },

  // Each leaves the port the relay and the probe reach without the OpenAI server.
  { flag: '--uds' },
  { flag: '--headless' },
  { flag: '--grpc' },

  // `/health` still answers while every endpoint the relay maps is gone, so the probe passes and every request fails.
  { flag: '--tokens-only' },
];

/** The relay and probe rules vLLM and vLLM-Omni share, since both run vLLM's argparse server. */
export const VLLM_SERVER_PLATFORM: PlatformSettings = {
  refusedFlags: SERVER_REFUSED_FLAGS,
  flagSpelling: FlagSpelling.ARGPARSE,

  // vLLM reads the key from here when no flag sets it. Keeping the server alive past its engine's death leaves the
  // container running and failing every request, where an exit would let Modelfleet see the instance fail.
  refusedEnvironment: ['VLLM_API_KEY', 'VLLM_KEEP_ALIVE_ON_ENGINE_DEATH'],
};

/** vLLM refuses `srt` and `vtt`, and answers `text` with its JSON body. Its own `diarized_json` no client asks for. */
const RESPONSE_FORMATS = ['json', 'text', 'verbose_json'];

/** One engine runs either a model that generates or one that pools into embeddings, never both. */
const GENERATE: ArgumentGroup[] = [['--runner', 'generate']];
const POOLING: ArgumentGroup[] = [['--runner', 'pooling']];

/** Tensor parallelism moves activations over NCCL, whose transport buffers live in `/dev/shm`. */
const SHARED_MEMORY_BYTES = GIB;

export const vllmDefinition: BackendDefinition = new PlatformFields({
  id: BackendId.VLLM,
  formatVersion: DEFINITION_FORMAT_VERSION,

  images: IMAGES,

  argv: [
    ['{{model_path}}'],
    ['--served-model-name', '{{served_model}}'],
    ['--host', '0.0.0.0'],
    ['--port', '{{port}}'],
    // vLLM runs on its first tensor x pipeline size cards, so the product must be every pinned card.
    ['--tensor-parallel-size', `{{gpus_per.${VllmField.PIPELINE_PARALLEL_SIZE}}}`],
    ['--enable-auto-tool-choice', '--tool-call-parser', `{{param.${VllmField.TOOL_CALL_PARSER}}}`],
  ],

  launchModeArgv: {},

  taskArgv: {
    [ModelTask.CHAT]: GENERATE,
    [ModelTask.TRANSCRIPTION]: GENERATE,
    [ModelTask.EMBEDDING]: POOLING,
  },

  environment: {
    ...VLLM_BASE_ENVIRONMENT,

    // vLLM otherwise abandons the engine's start at 600 seconds, whatever the start timeout allows.
    VLLM_ENGINE_READY_TIMEOUT_S: `{{param.${START_TIMEOUT_FIELD}}}`,
  },

  port: 8000,
  modelMount: '/models',

  container: {
    multiDevice: true,

    // No launch mode hands part of the model to host memory, so a CPU pinned beside a card would hold nothing.
    cpuOffload: false,
    devicePresentation: DevicePresentation.DEVICE_REQUEST,
    stopGraceSeconds: 30,
    sharedMemoryBytes: SHARED_MEMORY_BYTES,
  },

  // vLLM binds only once the engine is up.
  readiness: {
    probe: { method: ProbeMethod.GET, path: '/health', passStatuses: [200] },
  },

  platform: {
    ...VLLM_SERVER_PLATFORM,

    // Argv passes the tensor parallel size, so its short spelling is reserved with it.
    refusedFlags: [...SERVER_REFUSED_FLAGS, { flag: '--tensor-parallel-size', aliases: ['-tp'] }],

    exactFlags: ['--tokenizer'],
  },

  declaration: vllmDeclaration,

  operations: {
    [BackendOperation.CHAT_COMPLETIONS]: {
      path: '/v1/chat/completions',
      responseFormats: null,
      streaming: StreamDialect.OPENAI,
    },

    // vLLM defaults `store` to true, but stores nothing unless its environment enables it.
    [BackendOperation.RESPONSES]: {
      path: '/v1/responses',
      responseFormats: null,
      streaming: StreamDialect.OPENAI,
    },
    [BackendOperation.EMBEDDINGS]: {
      path: '/v1/embeddings',
      responseFormats: null,
      streaming: StreamDialect.NONE,
    },

    // vLLM streams a transcription as chat-shaped chunks, not OpenAI's transcript events.
    [BackendOperation.TRANSCRIPTION]: {
      path: '/v1/audio/transcriptions',
      responseFormats: RESPONSE_FORMATS,
      streaming: StreamDialect.NONE,
    },
    [BackendOperation.TRANSLATION]: {
      path: '/v1/audio/translations',
      responseFormats: RESPONSE_FORMATS,
      streaming: StreamDialect.NONE,
    },
  },

  vram: { estimate: { source: VramSource.CONFIGURATION, fractionField: VllmField.GPU_MEMORY_UTILIZATION } },
}).completed();
