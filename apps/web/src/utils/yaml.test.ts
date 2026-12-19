import { describe, expect, it } from 'vitest';

import { readDocument } from './yaml';

describe('readDocument', () => {
  it('reads a mapping into a configuration document', () => {
    expect(readDocument('image: llama:latest\nthreads: 16\n')).toEqual({ image: 'llama:latest', threads: 16 });
  });

  it('reads a document holding nothing as an empty mapping', () => {
    expect(readDocument('# nothing but a comment\n')).toEqual({});
  });

  it('reads nested mappings and lists', () => {
    expect(readDocument('placement:\n  gpus:\n    - nodeId: 1\n      deviceKey: GPU-1\n')).toEqual({
      placement: { gpus: [{ nodeId: 1, deviceKey: 'GPU-1' }] },
    });
  });

  it('answers null for a document that is not a mapping', () => {
    expect(readDocument('just a string\n')).toBeNull();
  });

  it('answers null for a document that does not parse', () => {
    expect(readDocument('image: [unclosed\n')).toBeNull();
  });
});
