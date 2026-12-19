import { z } from 'zod';

import { ModelFormat } from '../../model';
import { BackendField } from '../field/field';

/** The declaration's own fields plus every key it does not model, which a caller carries through untouched. */
export type BackendConfiguration = Readonly<Record<string, unknown>>;

const text = z.string().min(1);

/** A document holds these beside the backend's own keys. The effective configuration lists them in this order. */
export enum FleetKey {
  REPLICAS = 'replicas',
  PLACEMENT = 'placement',
  IDLE_TIMEOUT = 'idleTimeout',
  DECLARED_VRAM = 'vramGib',
}

export const ReferenceRequirement = z.strictObject({
  choiceField: text,
  choices: z.array(text).min(1),
  referenceField: text,
  architecture: text,
});

export type ReferenceRequirement = z.infer<typeof ReferenceRequirement>;

export const BackendHeading = z.strictObject({
  heading: text,
  label: text,
  description: text.optional(),
});

export type BackendHeading = z.infer<typeof BackendHeading>;

export const BackendGroup = z.strictObject({
  group: text,
  label: text,

  /** The order the group's headings are presented in, after the fields that name none. */
  headings: z.array(BackendHeading).optional(),
});

export type BackendGroup = z.infer<typeof BackendGroup>;

export const BackendDeclaration = z.strictObject({
  /** The document shape this declaration was written for, so a stored document can be migrated to it. */
  schemaVersion: z.number().int().min(1),

  formats: z.array(z.enum(ModelFormat)),

  /** The order the groups are presented in. Every field's group appears here. */
  groups: z.array(BackendGroup),

  fields: z.array(BackendField),

  /** Choices that crash the backend unless the file another field names has one architecture. */
  referenceRequirements: z.array(ReferenceRequirement).optional(),

  /** Shared settings the backend cannot honour, which the form hides and a document is refused for setting. */
  unsupportedFleetKeys: z.array(z.enum(FleetKey).exclude(['PLACEMENT'])).optional(),
});

export type BackendDeclaration = z.infer<typeof BackendDeclaration>;

export function servesFormat(declaration: BackendDeclaration, format: ModelFormat): boolean {
  return declaration.formats.includes(format);
}

export function supportsFleetKey(declaration: BackendDeclaration, key: string): boolean {
  return !(declaration.unsupportedFleetKeys ?? []).some(unsupported => unsupported === key);
}

export function backendField(declaration: BackendDeclaration, name: string): BackendField | undefined {
  return declaration.fields.find(field => field.name === name);
}
