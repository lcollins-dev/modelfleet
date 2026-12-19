import { BackendField, BackendFieldType, CONFIGURATION_SCHEMA_VERSION, BackendDeclaration } from '../../configuration';
import { ModelFormat } from '../../model';

export const GPU_MEMORY_GIB_FIELD = 'gpuMemoryGib';

export const ENFORCE_EAGER_FIELD = 'enforceEager';

const MEMORY = 'memory';
const ADVANCED = 'advanced';

const fields: BackendField[] = [
  {
    name: GPU_MEMORY_GIB_FIELD,
    label: 'GPU memory (GiB)',
    description: 'GPU memory per instance, in GiB, shared across pipeline stages.',
    group: MEMORY,
    type: BackendFieldType.NUMBER,
    default: 12,
    min: 1,
    max: 1024,
  },
  {
    name: ENFORCE_EAGER_FIELD,
    label: 'Eager mode',
    description: 'Start sooner and use less memory, but run slower.',
    group: MEMORY,
    type: BackendFieldType.BOOLEAN,
  },

  {
    name: 'trustRemoteCode',
    flag: '--trust-remote-code',
    aliases: ['--no-trust-remote-code'],
    label: 'Trust remote code',
    description: "Runs Python code from the model's folder. Enable only if you trust its source.",
    group: ADVANCED,
    type: BackendFieldType.BOOLEAN,
  },
  {
    name: 'stageInitTimeout',
    flag: '--stage-init-timeout',
    label: 'Stage start timeout (s)',
    description: 'Seconds allowed for each pipeline stage to start before it fails.',
    group: ADVANCED,
    type: BackendFieldType.INTEGER,
    min: 1,
  },
];

export const vllmOmniDeclaration: BackendDeclaration = {
  schemaVersion: CONFIGURATION_SCHEMA_VERSION,
  formats: [ModelFormat.SAFETENSORS],
  groups: [
    { group: MEMORY, label: 'Memory' },
    { group: ADVANCED, label: 'Advanced' },
  ],
  fields,
};
