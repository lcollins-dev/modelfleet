import type { McpServer } from '@modelcontextprotocol/server';
import type { z } from 'zod';

import { EventPartyType } from '@libs/dto';

import type { ApiKey } from '@/core/api-key/entities/api-key.entity';

import { WriteThrottleService } from '../throttle/write-throttle.service';
import type { IEventActor } from '@/core/event/event.service';

import { McpTool, ToolAnswer } from './mcp-tool';
import type { IWriteToolDefinition } from './types/write-tool-definition';

export const WRITE_FAILED_MESSAGE =
  'Modelfleet could not make the change. Check with the read tools whether it landed before retrying.';

/**
 * Registers tools that change the fleet, acting as the caller's key. Each call counts against the key's write limit
 * before it acts.
 */
export class WriteTool extends McpTool {
  protected readonly failedMessage = WRITE_FAILED_MESSAGE;

  private readonly actor: IEventActor;

  constructor(
    server: McpServer,
    caller: ApiKey,
    private readonly writeThrottleService: WriteThrottleService
  ) {
    super(server, caller);

    this.actor = { actorType: EventPartyType.API_KEY, actorId: `${caller.id}` };
  }

  register<Shape extends z.ZodRawShape, Output extends z.ZodObject>(
    name: string,
    definition: IWriteToolDefinition<Shape, Output>,
    write: (args: z.output<z.ZodObject<Shape>>, actor: IEventActor) => Promise<ToolAnswer<Output>>
  ): void {
    const annotations = {
      readOnlyHint: false,
      destructiveHint: definition.destructive,
      idempotentHint: definition.idempotent,
      openWorldHint: false,
    };

    this.registerTool(name, definition, annotations, async args => {
      await this.writeThrottleService.count(this.caller);

      return write(args, this.actor);
    });
  }
}
