import type { z } from 'zod';

import type { IReadToolDefinition } from './read-tool-definition';

export interface IWriteToolDefinition<
  Shape extends z.ZodRawShape,
  Output extends z.ZodObject,
> extends IReadToolDefinition<Shape, Output> {
  destructive: boolean;
  idempotent: boolean;
}
