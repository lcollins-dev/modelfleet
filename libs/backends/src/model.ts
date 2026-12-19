export enum ModelType {
  MODEL = 'model',
  PROJECTOR = 'projector',
  LORA = 'lora',
  CONTROL_VECTOR = 'control-vector',
  DRAFT = 'draft',
}

export enum ModelFormat {
  GGUF = 'gguf',
  SAFETENSORS = 'safetensors',

  GGML = 'ggml',

  PYTORCH = 'pytorch',
}

export const MODEL_FORMAT_LABELS: Readonly<Record<ModelFormat, string>> = {
  [ModelFormat.GGUF]: 'GGUF',
  [ModelFormat.SAFETENSORS]: 'safetensors',
  [ModelFormat.GGML]: 'ggml',
  [ModelFormat.PYTORCH]: 'PyTorch',
};

export enum ModelTask {
  CHAT = 'chat',
  EMBEDDING = 'embedding',
  RERANK = 'rerank',
  TRANSCRIPTION = 'transcription',
  SPEECH = 'speech',
}

export enum ProjectorModality {
  VISION = 'vision',
  AUDIO = 'audio',
  SPEECH = 'speech',
}

export const MODEL_FINGERPRINT_PATTERN = /^[0-9a-f]{64}$/;
