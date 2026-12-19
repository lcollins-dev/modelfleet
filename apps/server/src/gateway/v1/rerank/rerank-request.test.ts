import { describe, expect, it } from 'vitest';

import { rerankRequestSchema } from './rerank-request';

describe('rerankRequestSchema', () => {
  it("carries Jina's documents, multimodal items and a parameter it does not model through untouched", () => {
    const request = {
      model: 'bge-reranker',
      query: { text: 'A city skyline', image: 'https://example.com/query.png' },
      documents: ['A plain document', { text: 'A skyline at dusk', image: 'https://example.com/skyline.png' }],
      top_n: 1,
      my_own_parameter: 'kept',
    };

    expect(rerankRequestSchema.parse(request)).toEqual(request);
  });

  it("carries TEI's texts", () => {
    const request = { model: 'bge-reranker', query: 'What is a snake?', texts: ['A python'], return_text: true };

    expect(rerankRequestSchema.parse(request)).toEqual(request);
  });

  it('rejects a request carrying neither documents nor texts, naming documents', () => {
    const parsed = rerankRequestSchema.safeParse({ model: 'bge-reranker', query: 'hi' });

    expect(parsed.error?.issues[0].path).toEqual(['documents']);
  });

  it('rejects a request naming no model, or no query', () => {
    expect(rerankRequestSchema.safeParse({ query: 'hi', documents: ['a'] }).success).toBe(false);
    expect(rerankRequestSchema.safeParse({ model: 'bge-reranker', documents: ['a'] }).success).toBe(false);
  });
});
