import type { CallToolResult, McpServer, ToolAnnotations } from '@modelcontextprotocol/server';
import { HttpException, HttpStatus, Logger } from '@nestjs/common';
import { z } from 'zod';

import { isValidationResponse } from '@libs/dto';

import type { ApiKey } from '@/core/api-key/entities/api-key.entity';

import { McpTextAnswer, TEXT_FIELD } from './mcp-text-answer';
import type { IReadToolDefinition } from './types/read-tool-definition';

const SETTINGS_FIELD = 'settings';
const DOCUMENT_FIELD = 'document';

export type ToolAnswer<Output extends z.ZodObject> =
  | z.input<Output>
  | McpTextAnswer<Omit<z.input<Output>, typeof TEXT_FIELD>>;

/**
 * Registers tools on one caller's server. Each refuses an argument it does not take, naming it, so a mistyped filter
 * fails instead of being ignored, and answers a 4xx as its message, a field refusal as one `path: message` line per
 * field, and any other failure as a generic one, so no server detail reaches the agent. Each answer is checked against
 * the tool's output schema here, before the SDK checks it, so a mismatch is logged and answered generically rather than
 * sent as schema detail. An answer is sent as structured content and as its JSON text, which is all some clients pass
 * to the model, or an `McpTextAnswer` as its header's JSON and its text as a block of its own.
 */
export abstract class McpTool {
  private readonly logger = new Logger(this.constructor.name);

  protected abstract readonly failedMessage: string;

  constructor(
    private readonly server: McpServer,
    protected readonly caller: ApiKey
  ) {}

  protected registerTool<Shape extends z.ZodRawShape, Output extends z.ZodObject>(
    name: string,
    definition: IReadToolDefinition<Shape, Output>,
    annotations: ToolAnnotations,
    act: (args: z.output<z.ZodObject<Shape>>) => Promise<ToolAnswer<Output>>
  ): void {
    const inputSchema = z.strictObject(definition.inputSchema);
    const inputKeys = Object.keys(definition.inputSchema);

    this.server.registerTool(
      name,
      {
        title: definition.title,
        description: definition.description,
        inputSchema,
        outputSchema: definition.outputSchema,
        annotations: { title: definition.title, ...annotations },
      },
      args => {
        this.logger.log(
          { apiKeyId: this.caller.id, userId: this.caller.userId, tool: name },
          'registerTool(): Tool called'
        );

        return this.answer(name, definition.outputSchema, inputKeys, () => act(args));
      }
    );
  }

  private async answer(
    name: string,
    outputSchema: z.ZodObject,
    inputKeys: string[],
    act: () => Promise<unknown>
  ): Promise<CallToolResult> {
    try {
      const result = await act();
      const parsed = outputSchema.safeParse(result instanceof McpTextAnswer ? result.structured() : result);

      if (!parsed.success) {
        this.logger.error({ tool: name, issues: parsed.error.issues }, 'answer(): An answer did not match its schema');

        return this.failed();
      }

      if (result instanceof McpTextAnswer) {
        const header = Object.fromEntries(Object.entries(parsed.data).filter(([key]) => key !== TEXT_FIELD));

        return {
          content: [
            { type: 'text', text: JSON.stringify(header) },
            { type: 'text', text: result.text },
          ],
          structuredContent: parsed.data,
        };
      }

      return { content: [{ type: 'text', text: JSON.stringify(parsed.data) }], structuredContent: parsed.data };
    } catch (error) {
      if (error instanceof HttpException && error.getStatus() < HttpStatus.INTERNAL_SERVER_ERROR) {
        return { content: [{ type: 'text', text: this.refusal(error, inputKeys) }], isError: true };
      }

      this.logger.error({ error, tool: name }, 'answer(): A tool failed');

      return this.failed();
    }
  }

  /** A field refusal's message is a list, which Nest reads as a generic message, so each field is answered here. */
  private refusal(error: HttpException, inputKeys: string[]): string {
    const response = error.getResponse();

    if (!isValidationResponse(response)) {
      return error.message;
    }

    const lines = response.message.map(field =>
      field.path === '' ? field.message : `${this.fieldPath(field.path, inputKeys)}: ${field.message}`
    );

    return ['Refused:', ...lines].join('\n');
  }

  /** A tool taking settings writes them into a request's document, so a refusal of either names the settings. */
  private fieldPath(path: string, inputKeys: string[]): string {
    if (inputKeys.includes(path) || !inputKeys.includes(SETTINGS_FIELD)) {
      return path;
    }

    return path === DOCUMENT_FIELD ? SETTINGS_FIELD : `${SETTINGS_FIELD}.${path}`;
  }

  private failed(): CallToolResult {
    return { content: [{ type: 'text', text: this.failedMessage }], isError: true };
  }
}
