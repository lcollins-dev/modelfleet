import { z } from 'zod';

import { MODEL_FINGERPRINT_PATTERN } from '../../model';
import { BackendConfiguration } from '../declaration/declaration';
import { configuredValue } from '../document/values';
import { BackendField, BackendFieldType, FieldOf, HOST_DEVICE } from './field';
import { DeclaredNames } from './names';

/** Supplied by the runtime, since a companion's path and the cards an instance sees are known only once it is placed. */
export interface IFieldBinding {
  companionPath(field: string): string | undefined;

  /** The backend's name for the card at this position among the pinned cards, as the container sees it. */
  deviceName(position: number): string | undefined;
}

export interface IFieldIssue {
  key: string;
  message: string;
}

export abstract class FieldKind<TField extends BackendField> {
  /** False where the value is no one argument, so a flag, a variable or a placeholder has nothing to write. */
  readonly writesText: boolean = true;

  protected readonly onePerDeclaration: boolean = false;

  abstract schema(field: TField, names: DeclaredNames): z.ZodType;

  abstract text(field: TField, value: unknown, binding: IFieldBinding): string | undefined;

  issues(field: TField, earlier: readonly BackendField[]): IFieldIssue[] {
    return this.onePerDeclaration && earlier.some(other => other.type === field.type)
      ? [{ key: 'type', message: `is a second ${field.type} field` }]
      : [];
  }

  overlay(_inherited: unknown, own: unknown): unknown {
    return own;
  }

  valueText(field: TField, configuration: BackendConfiguration, binding: IFieldBinding): string | undefined {
    const value = configuredValue(field, configuration);

    return value === undefined ? undefined : this.text(field, value, binding);
  }

  protected bounded(schema: z.ZodNumber, bounds: { min?: number; max?: number }): z.ZodNumber {
    const { min, max } = bounds;
    const lower = min === undefined ? schema : schema.min(min, { error: `must be at least ${min}` });

    return max === undefined ? lower : lower.max(max, { error: `must be at most ${max}` });
  }
}

class BooleanKind extends FieldKind<FieldOf<BackendFieldType.BOOLEAN>> {
  schema(): z.ZodType {
    return z.boolean({ error: 'must be true or false' });
  }

  text(_field: FieldOf<BackendFieldType.BOOLEAN>, value: unknown): string | undefined {
    return typeof value === 'boolean' ? String(value) : undefined;
  }
}

class IntegerKind extends FieldKind<FieldOf<BackendFieldType.INTEGER>> {
  schema(field: FieldOf<BackendFieldType.INTEGER>): z.ZodType {
    return this.bounded(z.number({ error: 'must be a number' }).int({ error: 'must be a whole number' }), field);
  }

  text(_field: FieldOf<BackendFieldType.INTEGER>, value: unknown): string | undefined {
    return typeof value === 'number' ? String(value) : undefined;
  }
}

class NumberKind extends FieldKind<FieldOf<BackendFieldType.NUMBER>> {
  schema(field: FieldOf<BackendFieldType.NUMBER>): z.ZodType {
    return this.bounded(z.number({ error: 'must be a number' }), field);
  }

  text(_field: FieldOf<BackendFieldType.NUMBER>, value: unknown): string | undefined {
    return typeof value === 'number' ? String(value) : undefined;
  }
}

class TextKind extends FieldKind<FieldOf<BackendFieldType.TEXT>> {
  schema(field: FieldOf<BackendFieldType.TEXT>): z.ZodType {
    return this.lengthBounded(z.string({ error: 'must be text' }), field);
  }

  text(_field: FieldOf<BackendFieldType.TEXT>, value: unknown): string | undefined {
    return typeof value === 'string' ? value : undefined;
  }

  private lengthBounded(schema: z.ZodString, bounds: { minLength?: number; maxLength?: number }): z.ZodString {
    const { minLength, maxLength } = bounds;
    const lower =
      minLength === undefined ? schema : schema.min(minLength, { error: `must be at least ${minLength} characters` });

    return maxLength === undefined ? lower : lower.max(maxLength, { error: `must be at most ${maxLength} characters` });
  }
}

class ChoiceKind extends FieldKind<FieldOf<BackendFieldType.CHOICE>> {
  schema(field: FieldOf<BackendFieldType.CHOICE>): z.ZodType {
    return z.enum(field.choices, { error: `must be one of ${field.choices.join(', ')}` });
  }

  text(_field: FieldOf<BackendFieldType.CHOICE>, value: unknown): string | undefined {
    return typeof value === 'string' ? value : undefined;
  }
}

/** A list is written comma-joined, and not at all where it is empty or any entry is of another type. */
abstract class ListKind<TField extends BackendField> extends FieldKind<TField> {
  text(_field: TField, value: unknown): string | undefined {
    if (!Array.isArray(value) || value.length === 0) {
      return undefined;
    }

    const written = value.map(entry => this.entryText(entry));

    return written.every(entry => entry !== undefined) ? written.join(',') : undefined;
  }

  protected abstract entryText(entry: unknown): string | undefined;
}

class NumberListKind extends ListKind<FieldOf<BackendFieldType.NUMBER_LIST>> {
  schema(field: FieldOf<BackendFieldType.NUMBER_LIST>): z.ZodType {
    return z.array(this.bounded(z.number({ error: 'must be a number' }), field), {
      error: 'must be a list of numbers',
    });
  }

  protected entryText(entry: unknown): string | undefined {
    return typeof entry === 'number' ? String(entry) : undefined;
  }
}

class TextListKind extends ListKind<FieldOf<BackendFieldType.TEXT_LIST>> {
  schema(): z.ZodType {
    return z.array(z.string({ error: 'must be text' }), { error: 'must be a list of text entries' });
  }

  protected entryText(entry: unknown): string | undefined {
    return typeof entry === 'string' ? entry : undefined;
  }
}

/** Written as the path the referenced file is bound at, whatever fingerprint the document stores. */
class ModelReferenceKind extends FieldKind<FieldOf<BackendFieldType.MODEL_REFERENCE>> {
  schema(): z.ZodType {
    return z
      .string({ error: 'must be text' })
      .regex(MODEL_FINGERPRINT_PATTERN, { error: "must be a catalogued file's fingerprint" });
  }

  text(field: FieldOf<BackendFieldType.MODEL_REFERENCE>, _value: unknown, binding: IFieldBinding): string | undefined {
    return binding.companionPath(field.name);
  }
}

class EnvironmentKind extends FieldKind<FieldOf<BackendFieldType.ENVIRONMENT>> {
  override readonly writesText = false;

  protected override readonly onePerDeclaration = true;

  schema(_field: FieldOf<BackendFieldType.ENVIRONMENT>, names: DeclaredNames): z.ZodType {
    return names.environmentSchema();
  }

  text(): undefined {
    return undefined;
  }

  /** A variable set to `null` is unset, so a deployment can remove one its preset sets. */
  override overlay(inherited: unknown, own: unknown): unknown {
    if (!this.isVariables(own)) {
      return own;
    }

    const merged = { ...(this.isVariables(inherited) ? inherited : {}), ...own };

    return Object.fromEntries(Object.entries(merged).filter(([, value]) => value !== null));
  }

  private isVariables(value: unknown): value is Readonly<Record<string, unknown>> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }
}

/** Its entries reach the command line after every declared field, so it writes no one value of its own. */
class FlagsKind extends FieldKind<FieldOf<BackendFieldType.FLAGS>> {
  override readonly writesText = false;

  protected override readonly onePerDeclaration = true;

  schema(_field: FieldOf<BackendFieldType.FLAGS>, names: DeclaredNames): z.ZodType {
    return names.flagsSchema();
  }

  text(): undefined {
    return undefined;
  }
}

/** Written as the backend's name for the card, which depends on the image and on which cards the placement pinned. */
export class DeviceKind extends FieldKind<FieldOf<BackendFieldType.DEVICE>> {
  schema(field: FieldOf<BackendFieldType.DEVICE>): z.ZodType {
    const position = z
      .number({ error: 'must be a GPU position' })
      .int({ error: 'must be a whole number' })
      .min(0, { error: 'must be at least 0' });

    return field.hostName === undefined
      ? position
      : z.union([position, z.literal(HOST_DEVICE)], { error: `must be a GPU position or ${HOST_DEVICE}` });
  }

  text(field: FieldOf<BackendFieldType.DEVICE>, value: unknown, binding: IFieldBinding): string | undefined {
    if (value === HOST_DEVICE) {
      return field.hostName;
    }

    return typeof value === 'number' ? binding.deviceName(value) : undefined;
  }

  /** Undefined where the field is unset or keeps its work in RAM. */
  cardPosition(field: BackendField, configuration: BackendConfiguration): number | undefined {
    const value = field.type === BackendFieldType.DEVICE ? configuredValue(field, configuration) : undefined;

    return typeof value === 'number' ? value : undefined;
  }
}

export const DEVICE_KIND = new DeviceKind();

export class FieldKinds {
  constructor(private readonly kinds: { readonly [TType in BackendFieldType]: FieldKind<FieldOf<TType>> }) {}

  /** Sound because the kind is looked up by the field's own type, which the methods' bivariant parameters accept. */
  of(field: BackendField): FieldKind<BackendField> {
    return this.kinds[field.type];
  }
}

export const FIELD_KINDS = new FieldKinds({
  [BackendFieldType.BOOLEAN]: new BooleanKind(),
  [BackendFieldType.INTEGER]: new IntegerKind(),
  [BackendFieldType.NUMBER]: new NumberKind(),
  [BackendFieldType.TEXT]: new TextKind(),
  [BackendFieldType.CHOICE]: new ChoiceKind(),
  [BackendFieldType.NUMBER_LIST]: new NumberListKind(),
  [BackendFieldType.TEXT_LIST]: new TextListKind(),
  [BackendFieldType.MODEL_REFERENCE]: new ModelReferenceKind(),
  [BackendFieldType.ENVIRONMENT]: new EnvironmentKind(),
  [BackendFieldType.FLAGS]: new FlagsKind(),
  [BackendFieldType.DEVICE]: DEVICE_KIND,
});
