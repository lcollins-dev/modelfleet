import { describe, expect, it } from 'vitest';

import { buildDeclaration } from '../../test/declaration.factory';
import { BackendDeclaration } from './declaration';
import { declarationIssues } from './declaration-issues';

const withHeadings = (headings: string[], fieldHeadings: Record<string, string>): BackendDeclaration => {
  const declaration = buildDeclaration();

  return {
    ...declaration,
    groups: declaration.groups.map(group =>
      group.group === 'context'
        ? { ...group, headings: headings.map(heading => ({ heading, label: heading.toUpperCase() })) }
        : group
    ),
    fields: declaration.fields.map(field =>
      field.name in fieldHeadings ? { ...field, heading: fieldHeadings[field.name] } : field
    ),
  };
};

describe('declarationIssues', () => {
  it('accepts headings that each head a field of their group', () => {
    expect(declarationIssues(withHeadings(['window', 'rope'], { contextSize: 'window', ropeScale: 'rope' }))).toEqual(
      []
    );
  });

  it("refuses a field naming a heading its group does not list, even one another group's", () => {
    const declaration = withHeadings(['window'], { contextSize: 'window', ropeScale: 'rope' });

    expect(declarationIssues(declaration)).toEqual([
      { path: ['fields', 1, 'heading'], message: 'rope is not a heading of context' },
    ]);
  });

  it('refuses a heading declared twice in one group', () => {
    const declaration = withHeadings(['window', 'window'], { contextSize: 'window' });

    expect(declarationIssues(declaration)).toEqual([
      { path: ['groups', 0, 'headings', 1, 'heading'], message: 'window is declared twice in context' },
    ]);
  });

  it('refuses a heading no field names, which would render empty', () => {
    const declaration = withHeadings(['window', 'rope'], { contextSize: 'window' });

    expect(declarationIssues(declaration)).toEqual([
      { path: ['groups', 0, 'headings', 1, 'heading'], message: 'rope heads no field' },
    ]);
  });
});
