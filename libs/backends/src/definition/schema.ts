import { z } from 'zod';

import { BackendFieldType, BackendDeclaration, DeclaredNames, backendField, declarationIssues } from '../configuration';
import { BackendDefinition } from './definition';
import {
  DefinitionTarget,
  SETTING_TARGET,
  STAGE_TARGET,
  VRAM_FRACTION_TARGET,
  VRAM_SIZE_TARGET,
} from './launch/field-targets';
import { ArgumentGroup, elementProblems } from './launch/template';
import { BackendOperation, MULTIPART_OPERATIONS } from './serving/operation';
import { StageField, VramSource } from './vram';

export interface IDefinitionIssue {
  path: string;

  message: string;
}

export interface IDefinitionValidation {
  definition: BackendDefinition | null;

  issues: readonly IDefinitionIssue[];
}

const definitionSchema = BackendDefinition.superRefine((definition, context) => {
  for (const issue of crossIssues(definition)) {
    context.addIssue({ code: 'custom', path: issue.path, message: issue.message });
  }
});

export function validateDefinition(value: unknown): IDefinitionValidation {
  const parsed = definitionSchema.safeParse(value);

  if (!parsed.success) {
    return { definition: null, issues: parsed.error.issues.map(reportIssue) };
  }

  return { definition: parsed.data, issues: [] };
}

interface ICrossIssue {
  path: PropertyKey[];
  message: string;
}

function crossIssues(definition: BackendDefinition): ICrossIssue[] {
  const declaration = definition.declaration;

  return [
    ...declarationIssues(declaration).map(issue => ({ ...issue, path: ['declaration', ...issue.path] })),
    ...groupIssues(definition.argv, ['argv'], declaration),
    ...Object.entries(definition.launchModeArgv).flatMap(([mode, groups]) =>
      groupIssues(groups, ['launchModeArgv', mode], declaration)
    ),
    ...Object.entries(definition.taskArgv).flatMap(([task, groups]) =>
      groupIssues(groups, ['taskArgv', task], declaration)
    ),
    ...environmentIssues(definition.environment, declaration),
    ...(definition.entrypoint ?? []).flatMap((element, index) =>
      element.includes('{{')
        ? [{ path: ['entrypoint', index], message: 'is passed as written and cannot contain placeholders' }]
        : []
    ),
    ...vramIssues(definition, declaration),
    ...launchIssues(definition),
    ...upstreamModelIssues(definition),
    ...voicesIssues(definition),
    ...settingIssues(definition, declaration),
    ...weightsNameIssues(definition, declaration),
    ...deviceNameIssues(definition, declaration),
  ];
}

function groupIssues(
  groups: readonly ArgumentGroup[],
  path: PropertyKey[],
  declaration: BackendDeclaration
): ICrossIssue[] {
  return groups.flatMap((group, groupIndex) =>
    group.flatMap((element, elementIndex) =>
      elementProblems(element, declaration).map(message => ({ path: [...path, groupIndex, elementIndex], message }))
    )
  );
}

function environmentIssues(
  environment: Readonly<Record<string, string>>,
  declaration: BackendDeclaration
): ICrossIssue[] {
  const names = new DeclaredNames(declaration);

  return Object.entries(environment).flatMap(([name, value]) => {
    const path = ['environment', name];
    const shape = names.shapeProblem(name);
    const reserved = shape === null ? [] : [{ path, message: shape }];

    return [...reserved, ...elementProblems(value, declaration).map(message => ({ path, message }))];
  });
}

function vramIssues(definition: BackendDefinition, declaration: BackendDeclaration): ICrossIssue[] {
  const estimate = definition.vram.estimate;

  switch (estimate.source) {
    case VramSource.CONFIGURATION:
      return targetIssues(VRAM_FRACTION_TARGET, estimate.fractionField, declaration, [
        'vram',
        'estimate',
        'fractionField',
      ]);

    case VramSource.SIZE:
      return targetIssues(VRAM_SIZE_TARGET, estimate.gibField, declaration, ['vram', 'estimate', 'gibField']);

    default:
      return [];
  }
}

/** Stage shares are fractions of the stated size, so they need a size to divide. */
function launchIssues(definition: BackendDefinition): ICrossIssue[] {
  const vram = definition.vram;

  if (vram.launch === undefined) {
    return [];
  }

  const estimate =
    vram.estimate.source === VramSource.SIZE
      ? []
      : [{ path: ['vram', 'launch'], message: 'splits a stated size and needs a size estimate' }];

  return [...estimate, ...stageFieldIssues(definition.declaration, vram.launch.stageFields ?? [])];
}

/** A stage field with a flag or a variable of its own would reach every stage that way too. */
function stageFieldIssues(declaration: BackendDeclaration, stageFields: readonly StageField[]): ICrossIssue[] {
  return stageFields.flatMap((entry, index) =>
    targetIssues(STAGE_TARGET, entry.field, declaration, ['vram', 'launch', 'stageFields', index, 'field'])
  );
}

function upstreamModelIssues(definition: BackendDefinition): ICrossIssue[] {
  return MULTIPART_OPERATIONS.flatMap(operation =>
    definition.operations[operation]?.upstreamModel === undefined
      ? []
      : [
          {
            path: ['operations', operation, 'upstreamModel'],
            message: 'is relayed as a multipart form, which the gateway does not rewrite',
          },
        ]
  );
}

function voicesIssues(definition: BackendDefinition): ICrossIssue[] {
  return Object.entries(definition.operations).flatMap(([operation, capability]) =>
    operation === BackendOperation.SPEECH || capability.voices === undefined
      ? []
      : [{ path: ['operations', operation, 'voices'], message: 'is supported only for speech' }]
  );
}

function settingIssues(definition: BackendDefinition, declaration: BackendDeclaration): ICrossIssue[] {
  return Object.entries(definition.operations).flatMap(([operation, capability]) =>
    capability.setting === undefined
      ? []
      : targetIssues(SETTING_TARGET, capability.setting, declaration, ['operations', operation, 'setting'])
  );
}

function weightsNameIssues(definition: BackendDefinition, declaration: BackendDeclaration): ICrossIssue[] {
  const name = definition.weightsName;
  const companion = declaration.fields.some(
    field => field.type === BackendFieldType.MODEL_REFERENCE && field.name === name
  );

  return companion ? [{ path: ['weightsName'], message: `is where the ${String(name)} companion mounts` }] : [];
}

function deviceNameIssues(definition: BackendDefinition, declaration: BackendDeclaration): ICrossIssue[] {
  if (Object.keys(definition.deviceNames ?? {}).length > 0) {
    return [];
  }

  return declaration.fields.flatMap((field, index) =>
    field.type === BackendFieldType.DEVICE
      ? [{ path: ['declaration', 'fields', index, 'type'], message: 'needs card names in deviceNames' }]
      : []
  );
}

function targetIssues(
  target: DefinitionTarget,
  name: string,
  declaration: BackendDeclaration,
  path: PropertyKey[]
): ICrossIssue[] {
  const message = target.fieldProblem(name, backendField(declaration, name));

  return message === null ? [] : [{ path, message }];
}

function reportIssue(issue: z.core.$ZodIssue): IDefinitionIssue {
  return { path: pathLabel(issue.path), message: issue.message };
}

function pathLabel(path: readonly PropertyKey[]): string {
  return path
    .map((segment, index) => {
      if (typeof segment === 'number') {
        return `[${segment}]`;
      }

      return index === 0 ? String(segment) : `.${String(segment)}`;
    })
    .join('');
}
