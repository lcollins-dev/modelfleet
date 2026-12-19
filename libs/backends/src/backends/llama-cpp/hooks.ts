import { BackendOperation } from '../../definition';
import { BackendHook, HookKind, HookRegistry } from '../../runtime/hooks/hooks';
import { LlamaCppHook } from './definition';
import { llamaCppChatCompletions, llamaCppEmbeddings, llamaCppResponses, llamaCppTranscription } from './mapping';
import { llamaCppSizeVram } from './memory/sizing';

export const llamaCppHooks: HookRegistry = new Map<string, BackendHook>([
  [LlamaCppHook.VRAM, { kind: HookKind.SIZING, size: llamaCppSizeVram }],
  [
    LlamaCppHook.CHAT_COMPLETIONS,
    { kind: HookKind.MAPPING, operation: BackendOperation.CHAT_COMPLETIONS, mapping: llamaCppChatCompletions },
  ],
  [
    LlamaCppHook.RESPONSES,
    { kind: HookKind.MAPPING, operation: BackendOperation.RESPONSES, mapping: llamaCppResponses },
  ],
  [
    LlamaCppHook.EMBEDDINGS,
    { kind: HookKind.MAPPING, operation: BackendOperation.EMBEDDINGS, mapping: llamaCppEmbeddings },
  ],
  [
    LlamaCppHook.TRANSCRIPTION,
    { kind: HookKind.MAPPING, operation: BackendOperation.TRANSCRIPTION, mapping: llamaCppTranscription },
  ],
]);
