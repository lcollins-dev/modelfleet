import { z } from 'zod';

import { ModelType } from '../../model';

export enum BackendFieldType {
  BOOLEAN = 'boolean',
  INTEGER = 'integer',
  NUMBER = 'number',
  TEXT = 'text',
  CHOICE = 'choice',
  NUMBER_LIST = 'numberList',
  TEXT_LIST = 'textList',
  MODEL_REFERENCE = 'modelReference',
  ENVIRONMENT = 'environment',
  FLAGS = 'flags',
  DEVICE = 'device',
}

export enum FlagSpelling {
  EXACT = 'exact',

  /** A `--` flag reads `_` as `-`, as llama.cpp does. */
  UNDERSCORE_AS_HYPHEN = 'underscoreAsHyphen',

  /**
   * As `underscoreAsHyphen`, and a flag also names a longer one it begins, or a one-letter flag joined to its value,
   * as Python's argparse reads them.
   */
  ARGPARSE = 'argparse',
}

const text = z.string().min(1);

const fieldBase = {
  /** The key the field takes in a stored configuration document. */
  name: text,

  /** The backend's own command line flag. Absent where the field is not one argument, as `extraFlags` is not. */
  flag: text.optional(),

  /** Every other spelling the backend reads as `flag` or `offFlag`, so an extra flag cannot repeat the field unseen. */
  aliases: z.array(text).optional(),

  /** The environment variable the value is written into, for a backend configured through its environment. */
  variable: text.optional(),

  label: text,
  description: z.string(),

  /** A group the declaration lists. Group ids are the backend's own, not a set shared between backends. */
  group: text,

  /** One of its group's headings. A field naming none is presented before the group's headings. */
  heading: text.optional(),
};

const bounds = { min: z.number().optional(), max: z.number().optional() };

export const BackendField = z.discriminatedUnion('type', [
  z.strictObject({
    ...fieldBase,
    type: z.literal(BackendFieldType.BOOLEAN),
    default: z.boolean().optional(),

    /** The flag passed in place of `flag` where the value is false, for a setting the backend defaults to on. */
    offFlag: text.optional(),
  }),
  z.strictObject({
    ...fieldBase,
    ...bounds,
    type: z.literal(BackendFieldType.INTEGER),
    default: z.number().optional(),
  }),
  z.strictObject({ ...fieldBase, ...bounds, type: z.literal(BackendFieldType.NUMBER), default: z.number().optional() }),
  z.strictObject({
    ...fieldBase,
    type: z.literal(BackendFieldType.TEXT),
    default: z.string().optional(),
    minLength: z.number().int().min(0).optional(),
    maxLength: z.number().int().min(0).optional(),
  }),
  z.strictObject({
    ...fieldBase,
    type: z.literal(BackendFieldType.CHOICE),
    choices: z.array(text).min(1),
    default: z.string().optional(),
  }),
  z.strictObject({
    ...fieldBase,

    /** `min` and `max` bound each entry rather than the list's length. */
    ...bounds,
    type: z.literal(BackendFieldType.NUMBER_LIST),
    default: z.array(z.number()).optional(),
  }),
  z.strictObject({
    ...fieldBase,
    type: z.literal(BackendFieldType.TEXT_LIST),
    default: z.array(z.string()).optional(),
  }),

  /** The stored value is a catalogued file's fingerprint, which the server resolves to a path per node. */
  z.strictObject({
    ...fieldBase,
    type: z.literal(BackendFieldType.MODEL_REFERENCE),

    /** A fingerprint belongs to one fleet, so no declaration can name a default. */
    default: z.undefined().optional(),

    /** A document naming a catalogued row of any other type is refused on save. */
    modelType: z.enum(ModelType),
  }),

  z.strictObject({
    ...fieldBase,
    type: z.literal(BackendFieldType.ENVIRONMENT),
    default: z.undefined().optional(),

    /** Names the definition sets itself, which a document may not set. */
    reserved: z.array(text).optional(),

    /** Prefixes no name a document sets may start with, for a backend reading a whole family of variables. */
    reservedPrefixes: z.array(text).optional(),
  }),

  z.strictObject({
    ...fieldBase,
    type: z.literal(BackendFieldType.FLAGS),
    default: z.undefined().optional(),

    /** Flags the definition passes itself, each in every spelling it is known by. */
    reserved: z.array(text).optional(),

    /** Flags that would break an instance Modelfleet runs, each in every spelling it is known by. */
    refused: z.array(text).optional(),

    /** Engine flags that begin a longer claimed flag, which argparse reads as themselves rather than as abbreviations. */
    exact: z.array(text).optional(),

    spelling: z.enum(FlagSpelling).optional(),
  }),

  /** The stored value is a card's position among the placement's pinned cards, or `HOST_DEVICE` where `hostName` is set. */
  z.strictObject({
    ...fieldBase,
    type: z.literal(BackendFieldType.DEVICE),

    /** Which cards a placement pins belongs to the deployment, so no declaration can name a default. */
    default: z.undefined().optional(),

    /** What the backend reads as no card at all, for work it can keep in RAM. Absent where RAM is not offered. */
    hostName: text.optional(),
  }),
]);

export type BackendField = z.infer<typeof BackendField>;

export type FieldOf<TType extends BackendFieldType> = Extract<BackendField, { type: TType }>;

export type BooleanBackendField = FieldOf<BackendFieldType.BOOLEAN>;
export type IntegerBackendField = FieldOf<BackendFieldType.INTEGER>;
export type NumberBackendField = FieldOf<BackendFieldType.NUMBER>;
export type TextBackendField = FieldOf<BackendFieldType.TEXT>;
export type TextListBackendField = FieldOf<BackendFieldType.TEXT_LIST>;
export type ModelReferenceBackendField = FieldOf<BackendFieldType.MODEL_REFERENCE>;
export type EnvironmentBackendField = FieldOf<BackendFieldType.ENVIRONMENT>;
export type FlagsBackendField = FieldOf<BackendFieldType.FLAGS>;
export type DeviceBackendField = FieldOf<BackendFieldType.DEVICE>;

/** A device field's stored value for no card, which the backend is handed as the field's `hostName`. */
export const HOST_DEVICE = 'host';

/** Declared with no flag: the image names the container, not an argument the backend takes. */
export const IMAGE_FIELD = 'image';

/** The key every backend reserves for flags it does not model. One entry splits into the arguments it holds. */
export const EXTRA_FLAGS_FIELD = 'extraFlags';

export const ENVIRONMENT_FIELD = 'environment';

/** Read by the agent's readiness wait rather than passed to the backend. */
export const START_TIMEOUT_FIELD = 'startTimeoutSeconds';

/** Also the agent's timeout where a document clears the field to null. */
export const DEFAULT_START_TIMEOUT_SECONDS = 600;

const MAX_START_TIMEOUT_SECONDS = 86_400;

/** `note` follows the shared description, for what a backend's own flags need. Empty lists are left out. */
export function extraFlagsField(parts: {
  group: string;
  note?: string;
  reserved?: readonly string[];
  refused?: readonly string[];
  exact?: readonly string[];
  spelling?: FlagSpelling;
}): FlagsBackendField {
  const description =
    'One flag and value per entry; quote values with spaces. Memory changes may be missing from the VRAM estimate; set Declared VRAM for these.';
  const reserved = parts.reserved ?? [];
  const refused = parts.refused ?? [];
  const exact = parts.exact ?? [];

  return {
    name: EXTRA_FLAGS_FIELD,
    label: 'Extra flags',
    description: parts.note === undefined ? description : `${description} ${parts.note}`,
    group: parts.group,
    type: BackendFieldType.FLAGS,
    ...(reserved.length === 0 ? {} : { reserved: [...reserved] }),
    ...(refused.length === 0 ? {} : { refused: [...refused] }),
    ...(exact.length === 0 ? {} : { exact: [...exact] }),
    ...(parts.spelling === undefined ? {} : { spelling: parts.spelling }),
  };
}

export function startTimeoutField(group: string, defaultSeconds: number): IntegerBackendField {
  return {
    name: START_TIMEOUT_FIELD,
    label: 'Start timeout',
    description: 'Seconds allowed to become ready before the instance fails.',
    group,
    type: BackendFieldType.INTEGER,
    default: defaultSeconds,
    min: 1,
    max: MAX_START_TIMEOUT_SECONDS,
  };
}

/**
 * `environment` is the definition's own, whose names a document may not set, since the definition depends on them.
 * `refused` names variables the definition leaves unset but that would break an instance Modelfleet runs.
 */
export function environmentField(parts: {
  group: string;
  environment?: Readonly<Record<string, string>>;
  refused?: readonly string[];
  refusedPrefixes?: readonly string[];
}): EnvironmentBackendField {
  const field: EnvironmentBackendField = {
    name: ENVIRONMENT_FIELD,
    label: 'Environment variables',
    description:
      'One NAME=value per line; NAME alone unsets a preset variable. Modelfleet and GPU selection variables cannot be changed.',
    group: parts.group,
    type: BackendFieldType.ENVIRONMENT,
  };
  const reserved = [...Object.keys(parts.environment ?? {}), ...(parts.refused ?? [])];
  const prefixes = parts.refusedPrefixes ?? [];

  return {
    ...field,
    ...(reserved.length === 0 ? {} : { reserved }),
    ...(prefixes.length === 0 ? {} : { reservedPrefixes: [...prefixes] }),
  };
}
