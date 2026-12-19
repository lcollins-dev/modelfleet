import {
  BackendConfiguration,
  BackendDeclaration,
  BackendField,
  BackendFieldType,
  FieldTarget,
  IFieldBinding,
  IntegerBackendField,
  NumberBackendField,
  backendField,
  configuredBoolean,
  configuredValue,
  FIELD_KINDS,
} from '../../configuration';
import { StageSharesLaunch } from '../vram';

export interface IPlaceholderContext {
  configuration: BackendConfiguration;
  binding: IFieldBinding;
  gpuCount: number;
}

export abstract class DefinitionTarget extends FieldTarget {
  abstract fieldProblem(name: string, field: BackendField | undefined): string | null;
}

export abstract class PlaceholderTarget extends DefinitionTarget {
  abstract readonly prefix: string;

  names(placeholder: string): boolean {
    return placeholder.startsWith(this.prefix);
  }

  field(declaration: BackendDeclaration, placeholder: string): BackendField | undefined {
    return backendField(declaration, placeholder.slice(this.prefix.length));
  }

  abstract value(field: BackendField, context: IPlaceholderContext): string | undefined;

  protected passedTwiceProblem(placeholder: string, field: BackendField): string | null {
    if (!this.delivers || !this.passedOnField(field)) {
      return null;
    }

    const passage = this.passesOwnFlag(field) ? 'passes its own flag' : 'sets its own variable';

    return `{{${placeholder}}} names a field that already ${passage}`;
  }
}

class ParamTarget extends PlaceholderTarget {
  readonly prefix = 'param.';
  readonly delivers = true;

  fieldProblem(placeholder: string, field: BackendField | undefined): string | null {
    if (field === undefined) {
      return `{{${placeholder}}} names no declared field`;
    }

    return FIELD_KINDS.of(field).writesText
      ? this.passedTwiceProblem(placeholder, field)
      : `{{${placeholder}}} names a field with no single value to write`;
  }

  value(field: BackendField, context: IPlaceholderContext): string | undefined {
    return FIELD_KINDS.of(field).valueText(field, context.configuration, context.binding);
  }
}

/** The path a model reference field's file is bound at, whatever the document sets. */
class CompanionTarget extends PlaceholderTarget {
  readonly prefix = 'companion.';
  readonly delivers = true;

  fieldProblem(placeholder: string, field: BackendField | undefined): string | null {
    return field?.type === BackendFieldType.MODEL_REFERENCE
      ? this.passedTwiceProblem(placeholder, field)
      : `{{${placeholder}}} names no model reference field`;
  }

  value(field: BackendField, context: IPlaceholderContext): string | undefined {
    return context.binding.companionPath(field.name);
  }
}

/**
 * The pinned card count divided by a declared integer field's value, 1 where the field is unset. No value on a CPU-only
 * placement, or where the value does not divide the count.
 */
export class GpusPerTarget extends PlaceholderTarget {
  readonly prefix = 'gpus_per.';
  readonly delivers = false;

  fieldProblem(placeholder: string, field: BackendField | undefined): string | null {
    return field?.type === BackendFieldType.INTEGER && (field.min ?? 0) >= 1
      ? null
      : `{{${placeholder}}} names no integer field bounded at 1 or above`;
  }

  value(field: BackendField, context: IPlaceholderContext): string | undefined {
    const count = this.quotient(field, context.configuration, context.gpuCount);

    return count === undefined ? undefined : String(count);
  }

  undividedField(
    declaration: BackendDeclaration,
    placeholders: readonly string[],
    configuration: BackendConfiguration,
    gpuCount: number
  ): BackendField | null {
    const fields = placeholders
      .filter(placeholder => this.names(placeholder))
      .flatMap(placeholder => this.field(declaration, placeholder) ?? []);

    return fields.find(field => this.quotient(field, configuration, gpuCount) === undefined) ?? null;
  }

  private quotient(field: BackendField, configuration: BackendConfiguration, gpuCount: number): number | undefined {
    const divisor = configuredValue(field, configuration) ?? 1;

    if (gpuCount === 0 || typeof divisor !== 'number' || divisor < 1 || gpuCount % divisor !== 0) {
      return undefined;
    }

    return gpuCount / divisor;
  }
}

abstract class SwitchTarget extends DefinitionTarget {
  protected booleanProblem(name: string, field: BackendField | undefined): string | null {
    return field?.type === BackendFieldType.BOOLEAN ? null : `${name} names no declared boolean field`;
  }

  protected isOn(declaration: BackendDeclaration, configuration: BackendConfiguration, name: string): boolean {
    return configuredBoolean(declaration, configuration, name) === true;
  }
}

/** A boolean written into every stage's entry, since the engine refuses one flag that would reach several stages. */
export class StageTarget extends SwitchTarget {
  readonly delivers = true;

  fieldProblem(name: string, field: BackendField | undefined): string | null {
    const problem = this.booleanProblem(name, field);

    if (problem !== null || field === undefined) {
      return problem;
    }

    if (!this.passedOnField(field)) {
      return null;
    }

    return this.passesOwnFlag(field)
      ? `${name} must pass no flag of its own`
      : `${name} must set no variable of its own`;
  }

  switchedOnKeys(
    declaration: BackendDeclaration,
    launch: StageSharesLaunch,
    configuration: BackendConfiguration
  ): string[] {
    return (launch.stageFields ?? [])
      .filter(entry => this.isOn(declaration, configuration, entry.field))
      .map(entry => entry.key);
  }
}

export class SettingTarget extends SwitchTarget {
  readonly delivers = false;

  fieldProblem(name: string, field: BackendField | undefined): string | null {
    return this.booleanProblem(name, field);
  }

  admits(declaration: BackendDeclaration, configuration: BackendConfiguration, name: string): boolean {
    return this.isOn(declaration, configuration, name);
  }
}

abstract class VramFieldTarget extends DefinitionTarget {
  readonly delivers = false;

  protected abstract readonly boundsMessage: string;

  fieldProblem(name: string, field: BackendField | undefined): string | null {
    if (field === undefined || (field.type !== BackendFieldType.INTEGER && field.type !== BackendFieldType.NUMBER)) {
      return `${name} names no declared number field`;
    }

    return this.isBounded(field) ? null : `${name} ${this.boundsMessage}`;
  }

  protected abstract isBounded(field: IntegerBackendField | NumberBackendField): boolean;
}

export class VramSizeTarget extends VramFieldTarget {
  protected readonly boundsMessage = 'must have a minimum greater than 0';

  protected isBounded(field: IntegerBackendField | NumberBackendField): boolean {
    return field.min !== undefined && field.min > 0;
  }
}

export class VramFractionTarget extends VramFieldTarget {
  protected readonly boundsMessage = 'must have a minimum greater than 0 and a maximum of at most 1';

  protected isBounded(field: IntegerBackendField | NumberBackendField): boolean {
    return field.min !== undefined && field.min > 0 && field.max !== undefined && field.max <= 1;
  }
}

export const PARAM_TARGET = new ParamTarget();

export const COMPANION_TARGET = new CompanionTarget();

export const GPUS_PER_TARGET = new GpusPerTarget();

export const STAGE_TARGET = new StageTarget();

export const SETTING_TARGET = new SettingTarget();

export const VRAM_SIZE_TARGET = new VramSizeTarget();

export const VRAM_FRACTION_TARGET = new VramFractionTarget();

export class PlaceholderTargets {
  constructor(private readonly targets: readonly PlaceholderTarget[]) {}

  find(placeholder: string): PlaceholderTarget | undefined {
    return this.targets.find(target => target.names(placeholder));
  }
}

export const PLACEHOLDER_TARGETS = new PlaceholderTargets([PARAM_TARGET, GPUS_PER_TARGET, COMPANION_TARGET]);
