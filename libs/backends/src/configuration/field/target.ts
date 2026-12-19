import { BackendConfiguration } from '../declaration/declaration';
import { configuredValue } from '../document/values';
import { BackendField, BackendFieldType, BooleanBackendField } from './field';
import { FIELD_KINDS, IFieldBinding } from './kind';

export abstract class FieldTarget {
  /** False where Modelfleet reads the value itself rather than handing it to the engine. */
  abstract readonly delivers: boolean;

  /** Whether the field reaches the engine through a flag or a variable of its own, which no other target may repeat. */
  passedOnField(field: BackendField): boolean {
    return this.passesOwnFlag(field) || field.variable !== undefined;
  }

  protected passesOwnFlag(field: BackendField): boolean {
    return field.flag !== undefined || (field.type === BackendFieldType.BOOLEAN && field.offFlag !== undefined);
  }
}

export class FlagTarget extends FieldTarget {
  readonly delivers = true;

  fieldProblem(field: BackendField): string | null {
    if (field.aliases !== undefined && !this.passesOwnFlag(field)) {
      return 'defines aliases without a flag';
    }

    return field.flag !== undefined && !FIELD_KINDS.of(field).writesText
      ? 'cannot pass a flag because this field has no single value'
      : null;
  }

  arguments(field: BackendField, configuration: BackendConfiguration, binding: IFieldBinding): string[] {
    if (field.type === BackendFieldType.BOOLEAN) {
      return this.booleanArguments(field, configuredValue(field, configuration));
    }

    if (field.flag === undefined) {
      return [];
    }

    const written = FIELD_KINDS.of(field).valueText(field, configuration, binding);

    return written === undefined ? [] : [field.flag, written];
  }

  /** A boolean passes its flag only when true, so false with no off flag and no variable reaches the engine as nothing. */
  writesNothing(field: BackendField, value: unknown): boolean {
    return (
      field.type === BackendFieldType.BOOLEAN &&
      value === false &&
      field.offFlag === undefined &&
      field.variable === undefined
    );
  }

  private booleanArguments(field: BooleanBackendField, value: unknown): string[] {
    if (value !== true && value !== false) {
      return [];
    }

    const chosen = value ? field.flag : field.offFlag;

    return chosen === undefined ? [] : [chosen];
  }
}

export class VariableTarget extends FieldTarget {
  readonly delivers = true;

  fieldProblem(field: BackendField): string | null {
    return !FIELD_KINDS.of(field).writesText || this.passesOwnFlag(field)
      ? 'cannot set a variable because the field has no single value or already passes a flag'
      : null;
  }

  entry(field: BackendField, configuration: BackendConfiguration, binding: IFieldBinding): [string, string][] {
    if (field.variable === undefined) {
      return [];
    }

    const value = FIELD_KINDS.of(field).valueText(field, configuration, binding);

    return value === undefined ? [] : [[field.variable, value]];
  }
}

export const FLAG_TARGET = new FlagTarget();

export const VARIABLE_TARGET = new VariableTarget();
