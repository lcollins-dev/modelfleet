import type { z } from 'zod';

export interface IReadToolDefinition<Shape extends z.ZodRawShape, Output extends z.ZodObject> {
  title: string;
  description: string;
  inputSchema: Shape;
  outputSchema: Output;
}
