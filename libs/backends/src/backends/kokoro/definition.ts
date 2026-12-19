import { BackendId } from '../../backend-id';
import {
  BackendOperation,
  DEFINITION_FORMAT_VERSION,
  DevicePresentation,
  GIB,
  MIB,
  BackendDefinition,
  BackendImages,
  PlatformFields,
  ProbeMethod,
  StreamDialect,
  VramSource,
} from '../../definition';
import { kokoroDeclaration } from './declaration';

const SHARED_MEMORY_BYTES = 64 * MIB;

const IMAGES: BackendImages = {
  cuda: 'ghcr.io/remsky/kokoro-fastapi-gpu:v0.10.0',
  cpu: 'ghcr.io/remsky/kokoro-fastapi-cpu:v0.10.0',
};

const MODEL_MOUNT = '/models';

const ENVIRONMENT: Readonly<Record<string, string>> = {
  // Kokoro-FastAPI loads `v1_0/kokoro-v1_0.pth` and the `config.json` beside it from this directory.
  MODEL_DIR: MODEL_MOUNT,

  // Otherwise the script fetches the weights into the image's own directory before every start.
  DOWNLOAD_MODEL: 'false',

  // Modelfleet unloads idle instances itself.
  MODEL_AUTO_UNLOAD_TIMEOUT_SECONDS: '0',

  PORT: '{{port}}',
};

const REFUSED_ENVIRONMENT = [
  // The relay sends no key, so every request would be refused while the health probe still passes.
  'API_KEYS',

  // The probe and the relay reach the server on every interface.
  'HOST',

  // No voice pack can be mounted, so any other directory is empty and warmup fails.
  'VOICES_DIR',
];

export const kokoroDefinition: BackendDefinition = new PlatformFields({
  id: BackendId.KOKORO,
  formatVersion: DEFINITION_FORMAT_VERSION,

  images: IMAGES,

  entrypoint: ['/app/entrypoint.sh'],
  argv: [],
  launchModeArgv: {},
  taskArgv: {},

  environment: ENVIRONMENT,

  port: 8880,
  modelMount: MODEL_MOUNT,
  weightsName: 'v1_0',

  container: {
    multiDevice: false,
    cpuOffload: false,
    devicePresentation: DevicePresentation.DEVICE_REQUEST,
    stopGraceSeconds: 10,
    sharedMemoryBytes: SHARED_MEMORY_BYTES,
  },

  // The port opens only once the model is loaded and warmed up.
  readiness: {
    probe: {
      method: ProbeMethod.GET,
      path: '/health',
      passStatuses: [200],
      body: { path: 'status', equals: 'healthy' },
    },
  },

  platform: {
    imageNote:
      'The definition relies on how Kokoro-FastAPI v0.10 finds its weights and which model names it accepts, so ' +
      'test another tag before deploying it. An RTX 50 series card needs the -cu128 tag of the GPU image.',
    refusedEnvironment: REFUSED_ENVIRONMENT,
  },

  declaration: kokoroDeclaration,

  operations: {
    // Its `stream` sends raw audio in chunks rather than OpenAI's events, which a byte relay carries as it is.
    [BackendOperation.SPEECH]: {
      path: '/v1/audio/speech',
      responseFormats: ['mp3', 'opus', 'aac', 'flac', 'wav', 'pcm'],
      streaming: StreamDialect.NONE,

      // It refuses any model name outside a list built into the image.
      upstreamModel: 'kokoro',

      voices: { path: '/v1/audio/voices', list: 'voices' },
    },
  },

  // Kokoro-FastAPI publishes a 2.4 GB floor and a 3-4 GB peak for its 327 MB checkpoint.
  vram: { estimate: { source: VramSource.WEIGHTS, factor: 1, overheadBytesPerDevice: 3 * GIB } },
}).completed();
