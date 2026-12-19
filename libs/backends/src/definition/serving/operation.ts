import { z } from 'zod';

import { ProjectorModality } from '../../model';
import { VoiceListing } from '../probe/voices';

export enum BackendOperation {
  CHAT_COMPLETIONS = 'chatCompletions',
  RESPONSES = 'responses',
  EMBEDDINGS = 'embeddings',
  RERANK = 'rerank',
  TRANSCRIPTION = 'transcription',
  TRANSLATION = 'translation',
  SPEECH = 'speech',
}

/** A backend whose stream deviates from OpenAI's declares `NONE`, since nothing maps another dialect. */
export enum StreamDialect {
  NONE = 'none',
  OPENAI = 'openai',
}

export const OperationDefinition = z.strictObject({
  path: z.string().regex(/^\//, { error: 'must start with /' }),

  /** Null accepts any. */
  responseFormats: z.array(z.string().min(1)).nullable(),

  streaming: z.enum(StreamDialect),

  /** A mapping hook's name. Absent relays the operation as bytes both ways. */
  mapping: z.string().min(1).optional(),

  /** Replaces the request's `model`. A multipart operation takes none. */
  upstreamModel: z.string().min(1).optional(),

  /** Served only where the deployment names a projector with this modality. */
  projector: z.enum(ProjectorModality).optional(),

  /** A declared boolean field. Served only where the deployment turns it on. */
  setting: z.string().min(1).optional(),

  /** Speech alone. */
  voices: VoiceListing.optional(),
});

export type OperationDefinition = z.infer<typeof OperationDefinition>;

export const OperationDefinitions = z.partialRecord(z.enum(BackendOperation), OperationDefinition);

export type OperationDefinitions = z.infer<typeof OperationDefinitions>;

export const MULTIPART_OPERATIONS: readonly BackendOperation[] = [
  BackendOperation.TRANSCRIPTION,
  BackendOperation.TRANSLATION,
];
