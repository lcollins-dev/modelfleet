import { BackendId } from '../../backend-id';
import { FlagSpelling } from '../../configuration';
import {
  BackendOperation,
  DEFINITION_FORMAT_VERSION,
  DevicePresentation,
  GIB,
  BackendDefinition,
  BackendImages,
  PlatformFields,
  ProbeMethod,
  RefusedFlag,
  StreamDialect,
  VramSource,
} from '../../definition';
import { ProjectorModality } from '../../model';
import { LlamaCppField, llamaCppDeclaration } from './declaration';

/** Named here rather than beside the hooks, so the browser can read the definition without them. */
export enum LlamaCppHook {
  VRAM = 'llama.cpp/vram',
  CHAT_COMPLETIONS = 'llama.cpp/chat-completions',
  RESPONSES = 'llama.cpp/responses',
  EMBEDDINGS = 'llama.cpp/embeddings',
  TRANSCRIPTION = 'llama.cpp/transcription',
}

/** NCCL's transport buffers live in `/dev/shm` and outgrow Docker's 64 MB default under tensor split. */
const SHARED_MEMORY_BYTES = GIB;

/** Bump only after checking the declaration, the estimate and the hooks against the new build. */
const RELEASE = 'v1.2.0';

const IMAGES: BackendImages = {
  cuda: `ghcr.io/ggml-org/llama.cpp:server-cuda-${RELEASE}`,
  cpu: `ghcr.io/ggml-org/llama.cpp:server-${RELEASE}`,
};

const REFUSED_FLAGS: RefusedFlag[] = [
  // Argv passes these, since Modelfleet chooses the model and the name it is served under.
  { flag: '--model', aliases: ['-m'] },
  { flag: '--alias', aliases: ['-a'] },

  // Modelfleet downloads the weights itself, and each of these fetches a model the catalogue does not hold.
  { flag: '--hf-repo', aliases: ['-hf', '-hfr'] },
  { flag: '--hf-file', aliases: ['-hff'] },
  { flag: '--model-url', aliases: ['-mu'] },
  { flag: '--docker-repo', aliases: ['-dr'] },
  { flag: '--mmproj-url', aliases: ['-mmu'] },
  { flag: '--spec-draft-hf', aliases: ['-hfd', '-hfrd', '--hf-repo-draft'] },
  { flag: '--embd-gemma-default' },
  { flag: '--fim-qwen-1.5b-default' },
  { flag: '--fim-qwen-3b-default' },
  { flag: '--fim-qwen-7b-default' },
  { flag: '--fim-qwen-7b-spec' },
  { flag: '--fim-qwen-14b-spec' },
  { flag: '--fim-qwen-30b-default' },
  { flag: '--gpt-oss-20b-default' },
  { flag: '--gpt-oss-120b-default' },
  { flag: '--vision-gemma-4b-default' },
  { flag: '--vision-gemma-12b-default' },

  // The relay sends no key and speaks plain HTTP at the root, while `/health` stays open, so the probe passes and
  // every request fails.
  { flag: '--api-key' },
  { flag: '--api-key-file' },
  { flag: '--ssl-key-file' },
  { flag: '--ssl-cert-file' },
  { flag: '--api-prefix' },

  // Modelfleet unloads idle instances itself, and a reload aborts once another instance has taken the memory.
  { flag: '--sleep-idle-seconds' },

  // A tunnel publishes the model past the gateway's auth, quota and accounting.
  { flag: '--connect' },
  { flag: '--connect-code' },

  // Built-in tools run shell commands beside the model mount, and their routes are never relayed.
  { flag: '--tools' },
  { flag: '--tools-runtime' },
  { flag: '--agent', aliases: ['-ag'] },
  { flag: '--no-agent', aliases: ['-no-ag'] },
  { flag: '--mcp-servers-config' },
  { flag: '--mcp-servers-json' },
  { flag: '--ui-mcp-proxy', aliases: ['--webui-mcp-proxy'] },
  { flag: '--no-ui-mcp-proxy', aliases: ['--no-webui-mcp-proxy'] },
  { flag: '--ui-mcp-proxy-allow-private-urls', aliases: ['--webui-mcp-proxy-allow-private-urls'] },
  { flag: '--allow-unauthenticated-tools' },

  // Argv turns the web chat off, since nothing can reach it.
  { flag: '--ui', aliases: ['--webui'] },

  // Removed in llama.cpp v1.2.0, which refuses to start on any of them.
  { flag: '--draft-max', aliases: ['--draft', '--draft-n'] },
  { flag: '--draft-min', aliases: ['--draft-n-min'] },
  { flag: '--spec-ngram-size-n' },
  { flag: '--spec-ngram-size-m' },
  { flag: '--spec-ngram-min-hits' },
];

export const llamaCppDefinition: BackendDefinition = new PlatformFields({
  id: BackendId.LLAMA_CPP,
  formatVersion: DEFINITION_FORMAT_VERSION,

  images: IMAGES,

  // ggml's CUDA backend names each card the container sees CUDA0, CUDA1 and so on.
  deviceNames: { cuda: 'CUDA' },

  argv: [
    ['--model', '{{model_path}}'],
    ['--alias', '{{served_model}}'],

    // llama-server binds loopback by default, which nothing outside the container can reach.
    ['--host', '0.0.0.0'],
    ['--port', '{{port}}'],

    // The container publishes no host port and only the gateway's API operations reach the model,
    // so nothing could ever open the built-in chat page.
    ['--no-webui'],

    // The model is always a mounted file, so any download that slips past the refused flags fails instead of loading.
    ['--offline'],
  ],

  launchModeArgv: {},
  taskArgv: {},

  environment: {},
  port: 8080,
  modelMount: '/models',

  container: {
    multiDevice: true,
    cpuOffload: true,
    devicePresentation: DevicePresentation.DEVICE_REQUEST,

    // llama.cpp's main GPU and `--tensor-split` are read in device order, which the operator chose in pin order.
    pinOrderedDevices: true,
    stopGraceSeconds: 30,
    sharedMemoryBytes: SHARED_MEMORY_BYTES,
  },

  // llama-server answers `/health` with 503 and `Loading model` until the weights are in and a slot is free.
  readiness: {
    probe: { method: ProbeMethod.GET, path: '/health', passStatuses: [200], body: { path: 'status', equals: 'ok' } },
  },

  // llama-server reads a `LLAMA_ARG_` variable for every flag, so the environment would pass a refused flag unseen.
  platform: {
    refusedFlags: REFUSED_FLAGS,
    flagSpelling: FlagSpelling.UNDERSCORE_AS_HYPHEN,
    refusedEnvironment: ['LLAMA_API_KEY'],
    refusedEnvironmentPrefixes: ['LLAMA_ARG_'],
  },

  declaration: llamaCppDeclaration,

  operations: {
    [BackendOperation.CHAT_COMPLETIONS]: {
      path: '/v1/chat/completions',
      responseFormats: null,
      streaming: StreamDialect.OPENAI,
      mapping: LlamaCppHook.CHAT_COMPLETIONS,
    },
    [BackendOperation.RESPONSES]: {
      path: '/v1/responses',
      responseFormats: null,
      streaming: StreamDialect.OPENAI,
      mapping: LlamaCppHook.RESPONSES,
    },
    [BackendOperation.EMBEDDINGS]: {
      path: '/v1/embeddings',
      responseFormats: null,
      streaming: StreamDialect.NONE,
      mapping: LlamaCppHook.EMBEDDINGS,
    },

    // llama-server serves rerank only once `--reranking` sets rank pooling, and answers 501 without it.
    [BackendOperation.RERANK]: {
      path: '/v1/rerank',
      responseFormats: null,
      streaming: StreamDialect.NONE,
      setting: LlamaCppField.RERANKING,
    },

    // llama-server answers an audio GGUF loaded with its projector, and writes `json` alone (llama.cpp #21863).
    [BackendOperation.TRANSCRIPTION]: {
      path: '/v1/audio/transcriptions',
      responseFormats: ['json'],
      streaming: StreamDialect.NONE,
      mapping: LlamaCppHook.TRANSCRIPTION,
    },

    // llama-server loads the codec from the projector, and refuses `stream_format: sse`.
    [BackendOperation.SPEECH]: {
      path: '/v1/audio/speech',
      responseFormats: ['wav', 'pcm'],
      streaming: StreamDialect.NONE,
      projector: ProjectorModality.SPEECH,
      voices: { path: '/props', list: 'voices' },
    },
  },

  vram: { estimate: { source: VramSource.HOOK, hook: LlamaCppHook.VRAM } },
}).completed();
