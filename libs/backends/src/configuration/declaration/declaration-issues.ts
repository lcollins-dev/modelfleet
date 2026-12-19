import { BackendField } from '../field/field';
import { FIELD_KINDS } from '../field/kind';
import { DeclaredNames } from '../field/names';
import { FLAG_TARGET, VARIABLE_TARGET } from '../field/target';
import { BackendDeclaration } from './declaration';

export interface IDeclarationIssue {
  path: (string | number)[];

  message: string;
}

export function declarationIssues(declaration: BackendDeclaration): IDeclarationIssue[] {
  const listed = new Map(
    declaration.groups.map(entry => [entry.group, new Set((entry.headings ?? []).map(heading => heading.heading))])
  );
  const seen = new Set<string>();
  const names = new DeclaredNames(declaration);
  const issues: IDeclarationIssue[] = [];

  declaration.fields.forEach((field, index) => {
    if (seen.has(field.name)) {
      issues.push({ path: ['fields', index, 'name'], message: `${field.name} is declared twice` });
    }

    const headings = listed.get(field.group);

    if (headings === undefined) {
      issues.push({ path: ['fields', index, 'group'], message: `${field.group} is not a listed group` });
    } else if (field.heading !== undefined && !headings.has(field.heading)) {
      issues.push({
        path: ['fields', index, 'heading'],
        message: `${field.heading} is not a heading of ${field.group}`,
      });
    }

    for (const issue of FIELD_KINDS.of(field).issues(field, declaration.fields.slice(0, index))) {
      issues.push({ path: ['fields', index, issue.key], message: issue.message });
    }

    issues.push(...variableIssues(field, index, names));

    seen.add(field.name);
  });

  (declaration.referenceRequirements ?? []).forEach((requirement, index) => {
    const named = [
      { key: 'choiceField', name: requirement.choiceField },
      { key: 'referenceField', name: requirement.referenceField },
    ];

    for (const { key, name } of named) {
      if (!seen.has(name)) {
        issues.push({ path: ['referenceRequirements', index, key], message: `${name} is not a field` });
      }
    }
  });

  issues.push(...headingIssues(declaration));

  return issues;
}

function headingIssues(declaration: BackendDeclaration): IDeclarationIssue[] {
  return declaration.groups.flatMap((group, groupIndex) => {
    const seen = new Set<string>();

    return (group.headings ?? []).flatMap((entry, index): IDeclarationIssue[] => {
      const path = ['groups', groupIndex, 'headings', index, 'heading'];
      const twice = seen.has(entry.heading);
      const heads = declaration.fields.some(field => field.group === group.group && field.heading === entry.heading);

      seen.add(entry.heading);

      if (twice) {
        return [{ path, message: `${entry.heading} is declared twice in ${group.group}` }];
      }

      return heads ? [] : [{ path, message: `${entry.heading} heads no field` }];
    });
  });
}

function variableIssues(field: BackendField, index: number, names: DeclaredNames): IDeclarationIssue[] {
  if (field.variable === undefined) {
    const unpassed = FLAG_TARGET.fieldProblem(field);

    return unpassed === null ? [] : [{ path: ['fields', index, 'flag'], message: unpassed }];
  }

  const path = ['fields', index, 'variable'];
  const passedTwice = VARIABLE_TARGET.fieldProblem(field);
  const messages = [...(passedTwice === null ? [] : [passedTwice]), ...names.fieldIssues(index)];

  return messages.map(message => ({ path, message }));
}
