import { z } from 'zod';

export const ResponseRequest = z.looseObject({
  /** The deployment the gateway routes on, not the weights. */
  model: z.string().min(1),

  input: z.union([z.string(), z.array(z.looseObject({}))]),

  stream: z.boolean().nullish(),

  previous_response_id: z.string().nullish(),
  conversation: z.union([z.string(), z.looseObject({}), z.null()]).optional(),
  background: z.boolean().nullish(),
  store: z.boolean().nullish(),
});
export type ResponseRequest = z.infer<typeof ResponseRequest>;
