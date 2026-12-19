import { z } from 'zod';

import { BackendDeclaration } from '../declaration/declaration';
import { BackendFieldType, FlagSpelling } from './field';
import { FlagEntry } from './flag-entry';

export const ENVIRONMENT_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** Docker joins each variable as `NAME=value` into a C string, which ends at the first NUL. */
const NUL = '\0';

/** The form edits the map as one `NAME=value` line each, so a value spanning lines would split into variables on save. */
const LINE_BREAK = /[\r\n]/;

const MAX_VARIABLES = 128;

const MAX_VALUE_LENGTH = 8192;

/** The renderer presents the pinned cards, so anything setting one of these could widen what the placement pinned. */
const DEVICE_PRESENTATION_PREFIX = 'NVIDIA_';

const DEVICE_PRESENTATION = new Set([
  'CUDA_VISIBLE_DEVICES',
  'HIP_VISIBLE_DEVICES',
  'ROCR_VISIBLE_DEVICES',
  'GPU_DEVICE_ORDINAL',
]);

const HYPHEN = '-';
const UNDERSCORE = /_/g;
const LONG_FLAG = '--';

/** A dash and one letter, which argparse reads with its value joined on, as `-qawq` for `-q awq`. */
const SHORT_FLAG_LENGTH = 2;

/** vLLM's parser reads `--flag.key value` as `--flag '{"key": value}'`, so the flag is the text before the first dot. */
const KEY_SEPARATOR = '.';

/**
 * A document may set no variable its declaration reserves for the definition or writes from a field, and pass no
 * extra flag the definition passes, a declared field passes, or the backend refuses.
 */
export class DeclaredNames {
  private readonly reserved: ReadonlySet<string>;

  private readonly claimed: ReadonlySet<string>;

  private readonly reservedPrefixes: readonly string[];

  private readonly spelling: FlagSpelling;

  private readonly definitionFlags: ReadonlySet<string>;

  private readonly refusedFlags: ReadonlySet<string>;

  private readonly exactFlags: ReadonlySet<string>;

  private readonly fieldFlags: ReadonlyMap<string, string>;

  constructor(private readonly declaration: BackendDeclaration) {
    const environment = declaration.fields.find(field => field.type === BackendFieldType.ENVIRONMENT);
    const flags = declaration.fields.find(field => field.type === BackendFieldType.FLAGS);

    this.reserved = new Set(environment?.reserved ?? []);
    this.claimed = new Set([
      ...this.reserved,
      ...declaration.fields.flatMap(field => (field.variable === undefined ? [] : [field.variable])),
    ]);
    this.reservedPrefixes = environment?.reservedPrefixes ?? [];

    this.spelling = flags?.spelling ?? FlagSpelling.EXACT;
    this.definitionFlags = new Set((flags?.reserved ?? []).map(flag => this.spelled(flag)));
    this.refusedFlags = new Set((flags?.refused ?? []).map(flag => this.spelled(flag)));
    this.exactFlags = new Set((flags?.exact ?? []).map(flag => this.spelled(flag)));
    this.fieldFlags = new Map(
      declaration.fields.flatMap(field =>
        [field.flag, field.type === BackendFieldType.BOOLEAN ? field.offFlag : undefined, ...(field.aliases ?? [])]
          .filter(flag => flag !== undefined)
          .map((flag): [string, string] => [this.spelled(flag), field.label])
      )
    );
  }

  shapeProblem(name: string): string | null {
    if (!this.isVariableName(name)) {
      return 'must be a variable name';
    }

    return this.presentsDevices(name) ? 'is reserved, since the renderer sets the devices an instance sees' : null;
  }

  variableProblem(name: string): string | null {
    if (!this.isVariableName(name)) {
      return 'must use letters, digits and _ and not start with a digit';
    }

    if (this.presentsDevices(name)) {
      return 'is reserved because placement selects the visible GPUs';
    }

    return this.claimed.has(name) || this.reservedPrefixes.some(prefix => name.startsWith(prefix))
      ? 'is reserved by Modelfleet for this backend'
      : null;
  }

  /** Extra flags come last and a backend takes the last occurrence, so a repeated flag replaces what Modelfleet set. */
  flagProblem(entry: string): string | null {
    for (const name of new FlagEntry(entry).flagNames()) {
      const named = this.named(name);
      const shown = named === this.spelled(name) ? name : `${name} (read as ${named})`;
      const field = this.fieldFlags.get(named);

      if (this.definitionFlags.has(named)) {
        return `sets ${shown}, which Modelfleet passes itself`;
      }

      if (field !== undefined) {
        return `sets ${shown}, which the ${field} setting passes`;
      }

      if (this.refusedFlags.has(named)) {
        return `sets ${shown}, which breaks how Modelfleet runs this backend`;
      }
    }

    return null;
  }

  flagsSchema(): z.ZodType {
    return z
      .array(z.string({ error: 'must be text' }), { error: 'must be a list of text entries' })
      .superRefine((entries, context) => {
        entries.forEach((entry, index) => {
          const problem = this.flagProblem(entry);

          if (problem !== null) {
            context.addIssue({ code: 'custom', path: [index], message: problem });
          }
        });
      });
  }

  /** Whether a launch passes a document's extra flag entry, so one saved before a rule changed is dropped whole. */
  admitsFlags(entry: string): boolean {
    return this.flagProblem(entry) === null;
  }

  valueProblem(value: string): string | null {
    if (value.includes(NUL)) {
      return 'must not contain a NUL character';
    }

    if (LINE_BREAK.test(value)) {
      return 'must be on one line';
    }

    return value.length > MAX_VALUE_LENGTH ? `must be at most ${MAX_VALUE_LENGTH} characters` : null;
  }

  environmentSchema(): z.ZodType {
    return z
      .record(z.string(), z.string({ error: 'must be text. Quote a number or true/false' }).nullable(), {
        error: 'must map variable names to values',
      })
      .superRefine((environment, context) => {
        const names = Object.keys(environment);

        if (names.length > MAX_VARIABLES) {
          context.addIssue({ code: 'custom', message: `must set at most ${MAX_VARIABLES} variables` });
        }

        for (const name of names) {
          const value = environment[name];
          const problem = this.variableProblem(name) ?? (value === null ? null : this.valueProblem(value));

          if (problem !== null) {
            context.addIssue({ code: 'custom', path: [name], message: problem });
          }
        }
      });
  }

  /** Whether a launch passes a document's variable, so one saved before a rule changed is dropped rather than set. */
  admits(name: string, value: string): boolean {
    return this.variableProblem(name) === null && this.valueProblem(value) === null;
  }

  fieldIssues(index: number): string[] {
    const variable = this.declaration.fields[index].variable;

    if (variable === undefined) {
      return [];
    }

    const shape = this.shapeProblem(variable);
    const earlier = this.declaration.fields.slice(0, index).some(field => field.variable === variable);

    return [
      ...(shape === null ? [] : [shape]),
      ...(this.reserved.has(variable) ? ['is reserved by the definition'] : []),
      ...(earlier ? [`${variable} is written by two fields`] : []),
    ];
  }

  private spelled(flag: string): string {
    return this.spelling !== FlagSpelling.EXACT && flag.startsWith(LONG_FLAG) ? flag.replace(UNDERSCORE, HYPHEN) : flag;
  }

  private named(flag: string): string {
    const spelled = this.spelled(this.spelling === FlagSpelling.ARGPARSE ? flag.split(KEY_SEPARATOR)[0] : flag);

    // A bare `--` ends the options rather than abbreviating every long flag.
    if (this.spelling !== FlagSpelling.ARGPARSE || spelled === LONG_FLAG || this.isKnown(spelled)) {
      return spelled;
    }

    const joined = spelled.startsWith(LONG_FLAG) ? undefined : spelled.slice(0, SHORT_FLAG_LENGTH);
    const known = [...this.definitionFlags, ...this.fieldFlags.keys(), ...this.refusedFlags];

    return known.find(name => name.startsWith(spelled) || name === joined) ?? spelled;
  }

  private isKnown(flag: string): boolean {
    return (
      this.definitionFlags.has(flag) ||
      this.fieldFlags.has(flag) ||
      this.refusedFlags.has(flag) ||
      this.exactFlags.has(flag)
    );
  }

  private isVariableName(name: string): boolean {
    return ENVIRONMENT_NAME_PATTERN.test(name);
  }

  private presentsDevices(name: string): boolean {
    return name.startsWith(DEVICE_PRESENTATION_PREFIX) || DEVICE_PRESENTATION.has(name);
  }
}
