import {
  BackendConfiguration,
  BackendFieldType,
  DeclaredNames,
  IFieldBinding,
  VARIABLE_TARGET,
  configuredValue,
} from '../../../configuration';
import { BackendDefinition, fillPlaceholders } from '../../../definition';
import { ContainerDevices } from '../devices/container-devices';

/**
 * A container's variables: the document's, then those fields write, then the definition's own, each layer winning over
 * the one before, so a document can never replace what the definition depends on. The device variables come last.
 */
export class ContainerEnvironment {
  private readonly names: DeclaredNames;

  constructor(
    private readonly definition: BackendDefinition,
    private readonly configuration: BackendConfiguration,
    private readonly binding: IFieldBinding,
    private readonly devices: ContainerDevices
  ) {
    this.names = new DeclaredNames(definition.declaration);
  }

  /** `valueOf` fills the definition's placeholders. A definition variable with a placeholder left empty is unset. */
  variables(valueOf: (name: string) => string | undefined): Record<string, string> {
    return Object.fromEntries([
      ...this.documented(),
      ...this.written(),
      ...this.definitionVariables(valueOf),
      ...this.devices.variables(),
    ]);
  }

  /** Passed as written, with no placeholders. Drops what validation refuses, for a document saved before a rule. */
  private documented(): [string, string][] {
    return this.definition.declaration.fields.flatMap((field): [string, string][] => {
      if (field.type !== BackendFieldType.ENVIRONMENT) {
        return [];
      }

      const value = configuredValue(field, this.configuration);

      if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        return [];
      }

      return Object.entries(value).flatMap(([name, entry]: [string, unknown]): [string, string][] =>
        typeof entry === 'string' && this.names.admits(name, entry) ? [[name, entry]] : []
      );
    });
  }

  private written(): [string, string][] {
    return this.definition.declaration.fields.flatMap(field =>
      VARIABLE_TARGET.entry(field, this.configuration, this.binding)
    );
  }

  private definitionVariables(valueOf: (name: string) => string | undefined): [string, string][] {
    return Object.entries(this.definition.environment).flatMap(([name, value]): [string, string][] => {
      const filled = fillPlaceholders(value, valueOf);

      return filled === undefined ? [] : [[name, filled]];
    });
  }
}
