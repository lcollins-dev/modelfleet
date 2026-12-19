import { BackendId } from '../../backend-id';
import {
  BackendOperation,
  DEFINITION_FORMAT_VERSION,
  DevicePresentation,
  BackendDefinition,
  BackendImages,
  PlatformFields,
  ProbeMethod,
  RefusedFlag,
  StreamDialect,
  VramSource,
  MIB,
} from '../../definition';
import { whisperCppDeclaration } from './declaration';

const SHARED_MEMORY_BYTES = 64 * MIB;

/** v1.9.6's commit, since the registry publishes no version tags. */
const RELEASE = '96ec4d9823e9d0211944172da35f9f29134af990';

const IMAGES: BackendImages = {
  cuda: `ghcr.io/ggml-org/whisper.cpp:main-cuda-${RELEASE}`,
  cpu: `ghcr.io/ggml-org/whisper.cpp:main-${RELEASE}`,
};

/** Copied into the image from the source tree, which carries it as a test fixture. */
const VAD_MODEL_PATH = '/app/models/for-tests-silero-v6.2.0-ggml.bin';

const REFUSED_FLAGS: RefusedFlag[] = [
  // Argv passes the model, since Modelfleet chooses it, and the voice activity model.
  { flag: '--model', aliases: ['-m'] },
  { flag: '--vad-model', aliases: ['-vm'] },

  // It prefixes every route, `/health` among them, so neither the relay nor the probe reaches the server.
  { flag: '--request-path' },
];

export const whisperCppDefinition: BackendDefinition = new PlatformFields({
  id: BackendId.WHISPER_CPP,
  formatVersion: DEFINITION_FORMAT_VERSION,

  images: IMAGES,

  // The image's own entrypoint is `bash -c`, which would read the arguments as one shell string.
  entrypoint: ['whisper-server'],

  argv: [
    ['--model', '{{model_path}}'],

    // whisper-server binds loopback by default, which nothing outside the container can reach.
    ['--host', '0.0.0.0'],
    ['--port', '{{port}}'],

    // It serves `/inference` by default.
    ['--inference-path', '/v1/audio/transcriptions'],

    // Without conversion it reads 16 kHz WAV alone, and it writes converted files into its working directory.
    ['--convert'],
    ['--tmp-dir', '/tmp'],

    // whisper-server loads it only on a request that turns detection on, so passing it always keeps per-request
    // detection working and costs nothing otherwise.
    ['--vad-model', VAD_MODEL_PATH],
  ],

  launchModeArgv: {},
  taskArgv: {},
  environment: {},
  port: 8080,
  modelMount: '/models',

  container: {
    multiDevice: false,
    cpuOffload: false,
    devicePresentation: DevicePresentation.DEVICE_REQUEST,
    stopGraceSeconds: 10,
    sharedMemoryBytes: SHARED_MEMORY_BYTES,
  },

  // whisper-server answers `/health` with 503 until the model is loaded.
  readiness: {
    probe: { method: ProbeMethod.GET, path: '/health', passStatuses: [200], body: { path: 'status', equals: 'ok' } },
  },

  platform: {
    refusedFlags: REFUSED_FLAGS,
    imageNote: 'The image must carry whisper-server and ffmpeg, which converts uploads to the WAV the server reads.',
  },

  declaration: whisperCppDeclaration,

  // Translation is a `translate` form field on the same path rather than a route of its own, so it is not served.
  operations: {
    [BackendOperation.TRANSCRIPTION]: {
      path: '/v1/audio/transcriptions',
      responseFormats: ['json', 'text', 'verbose_json', 'srt', 'vtt'],
      streaming: StreamDialect.NONE,
    },
  },

  // Fitted to faster-whisper's 4.5 GB for Whisper large at fp16, whose ggml file is 3.1 GB.
  vram: { estimate: { source: VramSource.WEIGHTS, factor: 1.2, overheadBytesPerDevice: 768 * MIB } },
}).completed();
