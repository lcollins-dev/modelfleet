import type { ToolAnnotations } from '@modelcontextprotocol/server';
import type { z } from 'zod';

import { McpTool, ToolAnswer } from './mcp-tool';
import type { IReadToolDefinition } from './types/read-tool-definition';

export const TOOL_FAILED_MESSAGE =
  'Modelfleet could not read the data. Retry, then check server logs if it still fails.';

const READ_ONLY: ToolAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

export class ReadTool extends McpTool {
  protected readonly failedMessage = TOOL_FAILED_MESSAGE;

  register<Shape extends z.ZodRawShape, Output extends z.ZodObject>(
    name: string,
    definition: IReadToolDefinition<Shape, Output>,
    read: (args: z.output<z.ZodObject<Shape>>) => Promise<ToolAnswer<Output>>
  ): void {
    this.registerTool(name, definition, READ_ONLY, read);
  }
}
