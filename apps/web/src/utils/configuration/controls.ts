import { BackendField, BackendFieldType, FieldOf, HOST_DEVICE, ModelType } from '@libs/backends';
import type { ConfigurationValue } from '@libs/dto';

import type { ISelectOption } from '@/components/ui';

export enum FieldInput {
  SELECT = 'select',
  NUMBER = 'number',
  TEXTAREA = 'textarea',
  NUMBER_LIST = 'number-list',
  TEXT = 'text',
  MODEL_REFERENCE = 'model-reference',
}

export interface IFieldBounds {
  min?: number;
  max?: number;
  precision?: number;
}

/** `null` is the empty control, which saves as an absent key. */
export type ConfigurationFormValue = string | number | boolean | null;

type FilledFormValue = NonNullable<ConfigurationFormValue>;

const NUMBER_LIST_SEPARATOR = /[\s,]+/;

const LINE_SEPARATOR = '\n';

const VARIABLE_SEPARATOR = '=';

const BOOLEAN_ON = 'on';
const BOOLEAN_OFF = 'off';

/** A preset has no placement to count, and saving refuses a position past the deployment's selected GPUs. */
const OFFERED_GPU_POSITIONS = 8;

export abstract class FieldControl<TField extends BackendField> {
  abstract readonly input: FieldInput;

  readonly listPlaceholder: string | null = null;

  readonly presetLabel: string = 'Preset value';
  readonly restoreLabel: string = 'Use preset value';

  abstract read(field: TField, value: ConfigurationValue | undefined): ConfigurationFormValue;

  /** Undefined leaves the key out of the document, so it inherits. */
  abstract write(field: TField, value: FilledFormValue): ConfigurationValue | undefined;

  describeDefault(field: TField): string {
    if (field.default === undefined) {
      return 'the backend decides';
    }

    return Array.isArray(field.default) ? field.default.join(', ') : String(field.default);
  }

  options?(field: TField): ISelectOption<string>[];

  bounds?(field: TField): IFieldBounds;

  modelType?(field: TField): ModelType;

  selectedOption(value: ConfigurationFormValue): string | null {
    return typeof value === 'string' ? value : null;
  }

  optionValue(option: string | null): ConfigurationFormValue {
    return option;
  }

  protected splitList(value: FilledFormValue, separator: string | RegExp): string[] {
    return String(value)
      .split(separator)
      .map(entry => entry.trim())
      .filter(entry => entry.length > 0);
  }

  /** A cleared list control holds an empty string, so the key leaves the document rather than taking an empty list. */
  protected emptyToUndefined(entries: ConfigurationValue[]): ConfigurationValue[] | undefined {
    return entries.length > 0 ? entries : undefined;
  }
}

class BooleanControl extends FieldControl<FieldOf<BackendFieldType.BOOLEAN>> {
  readonly input = FieldInput.SELECT;

  read(_field: FieldOf<BackendFieldType.BOOLEAN>, value: ConfigurationValue | undefined): ConfigurationFormValue {
    return typeof value === 'boolean' ? value : null;
  }

  write(_field: FieldOf<BackendFieldType.BOOLEAN>, value: FilledFormValue): ConfigurationValue | undefined {
    return typeof value === 'boolean' ? value : undefined;
  }

  override options(): ISelectOption<string>[] {
    return [
      { label: 'On', value: BOOLEAN_ON },
      { label: 'Off', value: BOOLEAN_OFF },
    ];
  }

  override selectedOption(value: ConfigurationFormValue): string | null {
    if (typeof value === 'boolean') {
      return value ? BOOLEAN_ON : BOOLEAN_OFF;
    }

    return super.selectedOption(value);
  }

  override optionValue(option: string | null): ConfigurationFormValue {
    return option === null ? null : option === BOOLEAN_ON;
  }
}

abstract class NumberControl<TField extends BackendField> extends FieldControl<TField> {
  readonly input = FieldInput.NUMBER;

  read(_field: TField, value: ConfigurationValue | undefined): ConfigurationFormValue {
    return typeof value === 'number' ? value : null;
  }

  write(_field: TField, value: FilledFormValue): ConfigurationValue | undefined {
    return typeof value === 'number' ? value : undefined;
  }
}

class IntegerControl extends NumberControl<FieldOf<BackendFieldType.INTEGER>> {
  override bounds(field: FieldOf<BackendFieldType.INTEGER>): IFieldBounds {
    return { min: field.min, max: field.max, precision: 0 };
  }
}

class DecimalControl extends NumberControl<FieldOf<BackendFieldType.NUMBER>> {
  override bounds(field: FieldOf<BackendFieldType.NUMBER>): IFieldBounds {
    return { min: field.min, max: field.max };
  }
}

abstract class StringControl<TField extends BackendField> extends FieldControl<TField> {
  read(_field: TField, value: ConfigurationValue | undefined): ConfigurationFormValue {
    return typeof value === 'string' ? value : null;
  }

  write(_field: TField, value: FilledFormValue): ConfigurationValue | undefined {
    return typeof value === 'string' && value.length > 0 ? value : undefined;
  }
}

class TextControl extends StringControl<FieldOf<BackendFieldType.TEXT>> {
  readonly input = FieldInput.TEXT;
}

class ChoiceControl extends StringControl<FieldOf<BackendFieldType.CHOICE>> {
  readonly input = FieldInput.SELECT;

  override options(field: FieldOf<BackendFieldType.CHOICE>): ISelectOption<string>[] {
    return field.choices.map(choice => ({ label: choice, value: choice }));
  }
}

class ModelReferenceControl extends StringControl<FieldOf<BackendFieldType.MODEL_REFERENCE>> {
  readonly input = FieldInput.MODEL_REFERENCE;

  override describeDefault(): string {
    return 'none';
  }

  override modelType(field: FieldOf<BackendFieldType.MODEL_REFERENCE>): ModelType {
    return field.modelType;
  }
}

class NumberListControl extends FieldControl<FieldOf<BackendFieldType.NUMBER_LIST>> {
  readonly input = FieldInput.NUMBER_LIST;

  override readonly listPlaceholder = 'Comma-separated shares, one per device';

  read(_field: FieldOf<BackendFieldType.NUMBER_LIST>, value: ConfigurationValue | undefined): ConfigurationFormValue {
    return Array.isArray(value) ? value.join(', ') : null;
  }

  write(_field: FieldOf<BackendFieldType.NUMBER_LIST>, value: FilledFormValue): ConfigurationValue | undefined {
    return this.emptyToUndefined(this.splitList(value, NUMBER_LIST_SEPARATOR).map(entry => this.readNumber(entry)));
  }

  /** A non-numeric entry is carried through as text. */
  private readNumber(entry: string): ConfigurationValue {
    const parsed = Number(entry);

    return Number.isFinite(parsed) ? parsed : entry;
  }
}

/** Extra flags store the same list of text, one flag and its value per entry. */
class TextListControl<
  TField extends FieldOf<BackendFieldType.TEXT_LIST> | FieldOf<BackendFieldType.FLAGS>,
> extends FieldControl<TField> {
  readonly input = FieldInput.TEXTAREA;

  override readonly listPlaceholder = 'One entry per line';

  read(_field: TField, value: ConfigurationValue | undefined): ConfigurationFormValue {
    return Array.isArray(value) ? value.join(LINE_SEPARATOR) : null;
  }

  write(_field: TField, value: FilledFormValue): ConfigurationValue | undefined {
    return this.emptyToUndefined(this.splitList(value, LINE_SEPARATOR));
  }
}

class EnvironmentControl extends FieldControl<FieldOf<BackendFieldType.ENVIRONMENT>> {
  readonly input = FieldInput.TEXTAREA;

  override readonly listPlaceholder = 'One NAME=value per line';

  /** A deployment's variables merge over its preset's one at a time rather than replacing them. */
  override readonly presetLabel = 'Adds to preset values';
  override readonly restoreLabel = 'Use only preset values';

  read(_field: FieldOf<BackendFieldType.ENVIRONMENT>, value: ConfigurationValue | undefined): ConfigurationFormValue {
    return this.isMapping(value)
      ? Object.entries(value)
          .map(([name, entry]) => (entry === null ? name : `${name}${VARIABLE_SEPARATOR}${this.variableText(entry)}`))
          .join(LINE_SEPARATOR)
      : null;
  }

  /**
   * Splits each line at its first `=`, so a value may hold one, and trims the space around it. A bare name saves as
   * `null`, unsetting the preset's.
   */
  write(_field: FieldOf<BackendFieldType.ENVIRONMENT>, value: FilledFormValue): ConfigurationValue | undefined {
    const entries = this.splitList(value, LINE_SEPARATOR).map((line): [string, string | null] => {
      const separator = line.indexOf(VARIABLE_SEPARATOR);

      return separator === -1
        ? [line, null]
        : [line.slice(0, separator).trim(), line.slice(separator + VARIABLE_SEPARATOR.length).trimStart()];
    });

    return entries.length > 0 ? Object.fromEntries(entries) : undefined;
  }

  override describeDefault(): string {
    return 'none';
  }

  /** Written back as text, so a value that is not yet text shows as its YAML scalar, never as a display label. */
  private variableText(entry: ConfigurationValue): string {
    return typeof entry === 'string' ? entry : JSON.stringify(entry);
  }

  private isMapping(value: ConfigurationValue | undefined): value is Record<string, ConfigurationValue> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }
}

class DeviceControl extends FieldControl<FieldOf<BackendFieldType.DEVICE>> {
  readonly input = FieldInput.SELECT;

  read(_field: FieldOf<BackendFieldType.DEVICE>, value: ConfigurationValue | undefined): ConfigurationFormValue {
    return typeof value === 'number' || value === HOST_DEVICE ? value : null;
  }

  write(_field: FieldOf<BackendFieldType.DEVICE>, value: FilledFormValue): ConfigurationValue | undefined {
    return typeof value === 'number' || value === HOST_DEVICE ? value : undefined;
  }

  override options(field: FieldOf<BackendFieldType.DEVICE>): ISelectOption<string>[] {
    const positions = Array.from({ length: OFFERED_GPU_POSITIONS }, (_, position) => ({
      label: `GPU ${position}`,
      value: String(position),
    }));

    return field.hostName === undefined ? positions : [...positions, { label: 'RAM', value: HOST_DEVICE }];
  }

  override selectedOption(value: ConfigurationFormValue): string | null {
    return typeof value === 'number' ? String(value) : super.selectedOption(value);
  }

  override optionValue(option: string | null): ConfigurationFormValue {
    return option === null || option === HOST_DEVICE ? option : Number(option);
  }
}

export class FieldControls {
  constructor(private readonly controls: { readonly [TType in BackendFieldType]: FieldControl<FieldOf<TType>> }) {}

  /** Sound because the control is looked up by the field's own type, which the methods' bivariant parameters accept. */
  of(field: BackendField): FieldControl<BackendField> {
    return this.controls[field.type];
  }
}

export const FIELD_CONTROLS = new FieldControls({
  [BackendFieldType.BOOLEAN]: new BooleanControl(),
  [BackendFieldType.INTEGER]: new IntegerControl(),
  [BackendFieldType.NUMBER]: new DecimalControl(),
  [BackendFieldType.TEXT]: new TextControl(),
  [BackendFieldType.CHOICE]: new ChoiceControl(),
  [BackendFieldType.NUMBER_LIST]: new NumberListControl(),
  [BackendFieldType.TEXT_LIST]: new TextListControl<FieldOf<BackendFieldType.TEXT_LIST>>(),
  [BackendFieldType.MODEL_REFERENCE]: new ModelReferenceControl(),
  [BackendFieldType.ENVIRONMENT]: new EnvironmentControl(),
  [BackendFieldType.FLAGS]: new TextListControl<FieldOf<BackendFieldType.FLAGS>>(),
  [BackendFieldType.DEVICE]: new DeviceControl(),
});
