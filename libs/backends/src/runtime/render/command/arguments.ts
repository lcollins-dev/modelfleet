import {
  BackendConfiguration,
  BackendDeclaration,
  BackendFieldType,
  DeclaredNames,
  FLAG_TARGET,
  FlagEntry,
  IFieldBinding,
  configuredValue,
} from '../../../configuration';

/** Each model reference field's document key against the path its file is bound at in the container. */
export type CompanionPaths = ReadonlyMap<string, string>;

/** `deviceNames` are the backend's names for the pinned cards, in pin order. */
export class LaunchBinding implements IFieldBinding {
  constructor(
    private readonly paths: CompanionPaths,
    private readonly deviceNames: readonly string[] = []
  ) {}

  companionPath(field: string): string | undefined {
    return this.paths.get(field);
  }

  deviceName(position: number): string | undefined {
    return this.deviceNames[position];
  }
}

/**
 * One flag and value per declared field that has one, in declaration order, then the arguments each extra flags
 * entry the declaration admits holds. Extra flags come last so a backend that takes the final occurrence of a flag
 * resolves them over the declared fields.
 */
export function declaredArguments(
  declaration: BackendDeclaration,
  configuration: BackendConfiguration,
  binding: IFieldBinding = new LaunchBinding(new Map())
): readonly string[] {
  const declared = declaration.fields.flatMap(field => FLAG_TARGET.arguments(field, configuration, binding));

  return [...declared, ...extraFlags(declaration, configuration)];
}

function extraFlags(declaration: BackendDeclaration, configuration: BackendConfiguration): string[] {
  const field = declaration.fields.find(candidate => candidate.type === BackendFieldType.FLAGS);
  const value = field === undefined ? undefined : configuredValue(field, configuration);

  if (!Array.isArray(value)) {
    return [];
  }

  const names = new DeclaredNames(declaration);

  return value
    .filter(entry => typeof entry === 'string')
    .filter(entry => names.admitsFlags(entry))
    .flatMap(entry => new FlagEntry(entry).arguments());
}
