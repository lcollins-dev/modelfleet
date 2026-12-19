import { describe, expect, it } from 'vitest';

import { BackendField, BackendFieldType, BackendGroup, BackendId, declarationFor } from '@libs/backends';

import { configurationGroupIcon, headedFields } from './groups';

const field = (name: string, heading?: string): BackendField => ({
  name,
  label: name,
  description: '',
  group: 'context',
  heading,
  type: BackendFieldType.BOOLEAN,
});

const GROUP: BackendGroup = {
  group: 'context',
  label: 'Context',
  headings: [
    { heading: 'window', label: 'Context window' },
    { heading: 'rope', label: 'Context extension', description: 'Past the trained length.' },
    { heading: 'batching', label: 'Batching' },
  ],
};

describe('configurationGroupIcon', () => {
  it('has an icon of its own for every group a backend declares', () => {
    const fallback = configurationGroupIcon('unknown');
    const groups = Object.values(BackendId).flatMap(backend =>
      declarationFor(backend).groups.map(entry => entry.group)
    );

    expect(groups.filter(group => configurationGroupIcon(group) === fallback)).toEqual([]);
  });

  it('falls back rather than failing on a group it has no icon for', () => {
    expect(configurationGroupIcon('unknown')).toBeDefined();
  });
});

describe('headedFields', () => {
  it("puts the fields naming no heading first, then each heading's in the group's order", () => {
    const fields = [
      field('ropeScale', 'rope'),
      field('contextSize', 'window'),
      field('mlock'),
      field('batch', 'batching'),
    ];

    expect(
      headedFields(GROUP, fields).map(block => [block.heading?.label ?? null, block.fields.map(entry => entry.name)])
    ).toEqual([
      [null, ['mlock']],
      ['Context window', ['contextSize']],
      ['Context extension', ['ropeScale']],
      ['Batching', ['batch']],
    ]);
  });

  it('drops a heading none of the given fields names, and the unheaded block where every field has one', () => {
    const blocks = headedFields(GROUP, [field('contextSize', 'window')]);

    expect(blocks.map(block => block.heading?.heading)).toEqual(['window']);
  });

  it('gives a group without headings one unheaded block', () => {
    const blocks = headedFields({ group: 'cpu', label: 'CPU' }, [field('threads'), field('numa')]);

    expect(blocks).toEqual([{ heading: null, fields: [field('threads'), field('numa')] }]);
  });
});
