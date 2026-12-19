import { z } from 'zod';

import { BackendId } from '../backend-id';
import { BackendDeclaration, ENVIRONMENT_NAME_PATTERN } from '../configuration';
import { LaunchMode } from '../launch';
import { ModelTask } from '../model';
import { ContainerSettings } from './launch/container';
import { BackendImages, ImageVariant } from './launch/image';
import { PlatformSettings } from './launch/platform-fields';
import { ArgumentGroup } from './launch/template';
import { Readiness } from './probe/readiness';
import { OperationDefinitions } from './serving/operation';
import { VramDefinition } from './vram';

export const DEFINITION_FORMAT_VERSION = 1;

/** Checks each part alone. `validateDefinition` adds the checks across parts. */
export const BackendDefinition = z.strictObject({
  id: z.enum(BackendId),
  formatVersion: z.literal(DEFINITION_FORMAT_VERSION),

  images: BackendImages,

  /**
   * The backend's name for a card is its variant's prefix and the card's position among those the container sees, which
   * is pin order. A device field writes nothing on a variant left out.
   */
  deviceNames: z.partialRecord(z.enum(ImageVariant), z.string().min(1)).optional(),

  entrypoint: z.array(z.string().min(1)).min(1).optional(),

  argv: z.array(ArgumentGroup),

  /** Come after `argv`, and before the declared fields, so `extraFlags` still resolves over them. */
  launchModeArgv: z.partialRecord(z.enum(LaunchMode), z.array(ArgumentGroup)),

  /** Come after `launchModeArgv`. A set two of the model's tasks share is passed once. */
  taskArgv: z.partialRecord(z.enum(ModelTask), z.array(ArgumentGroup)),

  /** A variable is left unset where any placeholder in its value has no value. Wins over a document's. */
  environment: z.record(z.string().regex(ENVIRONMENT_NAME_PATTERN, { error: 'must be a variable name' }), z.string()),
  port: z.number().int().min(1).max(65_535),

  modelMount: z
    .string()
    .regex(/^\/./, { error: 'must be an absolute directory' })
    .refine(path => !path.split('/').includes('..'), { error: 'must not climb out with ..' }),

  /** Replaces the weights' own name inside `modelMount`. A split set keeps its shards' names. */
  weightsName: z
    .string()
    .regex(/^[^/]+$/, { error: 'must be one path segment' })
    .refine(name => name !== '.' && name !== '..', { error: 'must name a file or directory' })
    .optional(),

  container: ContainerSettings,

  /** Read when the declaration's platform fields are built, so the declaration already reflects it. */
  platform: PlatformSettings.optional(),

  readiness: Readiness,
  declaration: BackendDeclaration,
  operations: OperationDefinitions,
  vram: VramDefinition,
});

export type BackendDefinition = z.infer<typeof BackendDefinition>;
