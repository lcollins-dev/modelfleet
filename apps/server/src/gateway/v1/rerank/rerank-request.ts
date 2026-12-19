import { z } from 'zod';

const rerankInputSchema = z.union([z.string(), z.looseObject({})]);

/** Jina's shape carries `documents`, and TEI's `texts`. */
export const rerankRequestSchema = z
  .looseObject({
    /** The deployment the gateway routes on, not the weights. */
    model: z.string().min(1),

    query: rerankInputSchema,
    documents: z.array(rerankInputSchema).optional(),
    texts: z.array(rerankInputSchema).optional(),

    top_n: z.number().int().nullish(),
  })
  .refine(request => request.documents !== undefined || request.texts !== undefined, {
    path: ['documents'],
    error: 'Provide the documents to rank, as documents or texts.',
  });
export type RerankRequest = z.infer<typeof rerankRequestSchema>;
