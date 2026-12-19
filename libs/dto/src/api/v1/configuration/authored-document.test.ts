import { describe, expect, it } from 'vitest';

import { AuthoredDocument, DocumentEdits } from './authored-document';

const edit = (document: string, edits: DocumentEdits): string => new AuthoredDocument(document).withEdits(edits);

describe('AuthoredDocument', () => {
  describe('withEdits', () => {
    it('keeps the comments and key order around an edited key', () => {
      const document = '# Tuned for a single 4090\nimage: llama:latest\n\nthreads: 16\n';

      expect(edit(document, { threads: 8 })).toBe('# Tuned for a single 4090\nimage: llama:latest\n\nthreads: 8\n');
    });

    it('keeps a key the edits do not name', () => {
      expect(edit('placement:\n  nodeIds:\n    - 1\n', { threads: 8 })).toBe(
        'placement:\n  nodeIds:\n    - 1\nthreads: 8\n'
      );
    });

    it('replaces a document that is not a mapping', () => {
      expect(edit('just a string\n', { threads: 8 })).toBe('threads: 8\n');
    });

    it('removes a key mapped to undefined', () => {
      expect(edit('image: llama:latest\nthreads: 16\n', { threads: undefined })).toBe('image: llama:latest\n');
    });

    it('builds a document from nothing', () => {
      expect(edit('', { image: 'llama:latest' })).toBe('image: llama:latest\n');
    });

    it('writes a key added to an emptied document in block style', () => {
      const emptied = edit('threads: 16\n', { threads: undefined });

      expect(edit(emptied, { image: 'llama:latest' })).toBe('image: llama:latest\n');
    });

    it('writes a list as a block sequence', () => {
      expect(edit('', { extraFlags: ['--mlock', '--no-mmap'] })).toBe('extraFlags:\n  - --mlock\n  - --no-mmap\n');
    });
  });
});
