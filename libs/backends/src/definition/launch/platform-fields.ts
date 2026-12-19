import { z } from 'zod';

import {
  BackendDeclaration,
  BackendField,
  BackendGroup,
  DEFAULT_START_TIMEOUT_SECONDS,
  FlagSpelling,
  environmentField,
  extraFlagsField,
  startTimeoutField,
} from '../../configuration';
import { BackendDefinition } from '../definition';
import { imageField } from './image';
import { ArgumentGroup } from './template';

const text = z.string().min(1);

const flag = z.string().regex(/^-/, { error: 'must start with -' });

export const RefusedFlag = z.strictObject({ flag, aliases: z.array(flag).optional() });

export type RefusedFlag = z.infer<typeof RefusedFlag>;

export const PlatformSettings = z.strictObject({
  imageNote: text.optional(),

  startTimeoutSeconds: z.number().int().min(1).optional(),

  extraFlagsNote: text.optional(),

  /** Flags that break an instance Modelfleet runs. Argv flags are refused already, and an entry naming one adds aliases. */
  refusedFlags: z.array(RefusedFlag).optional(),

  flagSpelling: z.enum(FlagSpelling).optional(),

  /** Engine flags that begin a longer claimed flag, which argparse reads as themselves rather than as abbreviations. */
  exactFlags: z.array(flag).optional(),

  /** Variables the definition leaves unset but that would break an instance Modelfleet runs. */
  refusedEnvironment: z.array(text).optional(),

  /** For a backend that reads a variable for every flag, so the environment cannot pass a refused one. */
  refusedEnvironmentPrefixes: z.array(text).optional(),
});

export type PlatformSettings = z.infer<typeof PlatformSettings>;

const CONTAINER_GROUP: BackendGroup = { group: 'container', label: 'Container' };

const ADVANCED_GROUP: BackendGroup = { group: 'advanced', label: 'Advanced' };

/** A backend's declaration lists its engine's fields alone, and every field built from a definition part is added here. */
export class PlatformFields {
  private readonly settings: PlatformSettings;

  constructor(private readonly definition: BackendDefinition) {
    this.settings = definition.platform ?? {};
  }

  completed(): BackendDefinition {
    return { ...this.definition, declaration: this.declaration(this.definition.declaration) };
  }

  private declaration(engine: BackendDeclaration): BackendDeclaration {
    const flags = this.takesArguments() ? [this.flagsField()] : [];
    const listsAdvanced = engine.groups.some(entry => entry.group === ADVANCED_GROUP.group);
    const advanced = flags.length > 0 && !listsAdvanced ? [ADVANCED_GROUP] : [];

    return {
      ...engine,
      groups: [CONTAINER_GROUP, ...engine.groups, ...advanced],
      fields: [...this.containerFields(), ...engine.fields, ...flags],
    };
  }

  private containerFields(): BackendField[] {
    const group = CONTAINER_GROUP.group;

    return [
      imageField({ group, images: this.definition.images, note: this.settings.imageNote }),
      environmentField({
        group,
        environment: this.definition.environment,
        refused: this.settings.refusedEnvironment,
        refusedPrefixes: this.settings.refusedEnvironmentPrefixes,
      }),
      startTimeoutField(group, this.settings.startTimeoutSeconds ?? DEFAULT_START_TIMEOUT_SECONDS),
    ];
  }

  /** A refused flag sharing a spelling with an argv flag is the definition's own, so every spelling of it is reserved. */
  private flagsField(): BackendField {
    const own = this.argvFlags();
    const spellings = (this.settings.refusedFlags ?? []).map(entry => [entry.flag, ...(entry.aliases ?? [])]);
    const owned = spellings.filter(names => names.some(name => own.includes(name)));
    const refused = spellings.filter(names => !owned.includes(names));

    return extraFlagsField({
      group: ADVANCED_GROUP.group,
      note: this.settings.extraFlagsNote,
      reserved: [...new Set([...own, ...owned.flat()])],
      refused: [...new Set(refused.flat())],
      exact: this.settings.exactFlags,
      spelling: this.settings.flagSpelling,
    });
  }

  private argvFlags(): string[] {
    const groups: ArgumentGroup[] = [
      ...this.definition.argv,
      ...Object.values(this.definition.launchModeArgv).flat(),
      ...Object.values(this.definition.taskArgv).flat(),
    ];

    return groups.flat().filter(element => element.startsWith('-') && !element.includes('{{'));
  }

  /** An engine started with no arguments of its own reads its settings from its environment alone. */
  private takesArguments(): boolean {
    return this.definition.argv.length > 0;
  }
}
