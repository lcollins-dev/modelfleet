import type { McpServer } from '@modelcontextprotocol/server';
import { Injectable } from '@nestjs/common';
import { z } from 'zod';

import { InstanceState } from '@libs/agent-protocol';

import { ApiKey } from '@/core/api-key/entities/api-key.entity';

import { InstanceOutputReadService, OUTPUT_REACH_LINES } from './instance-output-read.service';
import { InstanceReadService } from './instance-read.service';

import { McpFields } from '../../registration/mcp-fields';
import { McpToolProvider } from '../../registration/mcp-tool-provider';
import { ReadTool } from '../../registration/read-tool';
import { mcpInstanceDetailSchema, mcpInstancePageSchema, mcpOutputAnswerSchema } from './schemas/instance';

const LIMIT_DEFAULT = 200;
const LIMIT_MAX = 2_000;
const CONTAINS_MAX_LENGTH = 200;
const CONTEXT_MAX = 20;
const WAIT_SECONDS_MAX = 20;

const KEY_MESSAGE = 'Give an instanceKey from list_instances, get_deployment or get_node.';

@Injectable()
export class InstanceToolsService extends McpToolProvider {
  private readonly fields = new McpFields();

  constructor(
    private readonly instanceReadService: InstanceReadService,
    private readonly instanceOutputReadService: InstanceOutputReadService
  ) {
    super();
  }

  register(server: McpServer, caller: ApiKey): void {
    const tools = new ReadTool(server, caller);

    tools.register(
      'list_instances',
      {
        title: 'List instances',
        description: 'Instances across the fleet, by node then age. Messages are cut short; get_instance has more.',
        inputSchema: {
          state: z.array(z.enum(InstanceState)).min(1).optional(),
          deploymentId: this.fields.id('list_deployments').optional(),
          nodeId: this.fields.id('list_nodes').optional(),
          onOlderSettings: z
            .boolean()
            .optional()
            .describe('True: older settings than the deployment. False: current settings.'),
          page: this.fields.page(),
          pageSize: this.fields.pageSize(),
        },
        outputSchema: mcpInstancePageSchema,
      },
      filter => this.instanceReadService.page(filter)
    );

    tools.register(
      'get_instance',
      {
        title: 'Get instance',
        description:
          "One instance with its live VRAM and RAM use. A failed launch's message holds the backend's final output.",
        inputSchema: { instanceKey: this.instanceKey() },
        outputSchema: mcpInstanceDetailSchema,
      },
      ({ instanceKey }) => this.instanceReadService.instance(instanceKey)
    );

    tools.register(
      'read_instance_output',
      {
        title: 'Read instance output',
        description:
          'Container output with secrets removed, newest lines by default. ' +
          `Reads back at most ${OUTPUT_REACH_LINES.toLocaleString('en-GB')} lines. ` +
          'If a failed instance has no container, returns its saved output. Each live output read is logged under ' +
          'your key, and every call counts toward a rate limit.',
        inputSchema: {
          instanceKey: this.instanceKey(),
          limit: z
            .int({ error: `Ask for 1 to ${LIMIT_MAX} lines.` })
            .min(1, { error: `Ask for 1 to ${LIMIT_MAX} lines.` })
            .max(LIMIT_MAX, { error: `Ask for 1 to ${LIMIT_MAX} lines.` })
            .default(LIMIT_DEFAULT)
            .describe('Lines to return. With contains, counts matches.'),
          after: z
            .string()
            .max(64)
            .optional()
            .describe('Read after this nextCursor or ISO 8601 date. Use nextCursor to follow output.'),
          contains: z
            .string()
            .min(1)
            .max(CONTAINS_MAX_LENGTH, { error: `Search with at most ${CONTAINS_MAX_LENGTH} characters.` })
            .optional()
            .describe('Literal text to match, ignoring case. Matches are marked " : ", context " - ", gaps "--".'),
          context: z
            .int()
            .min(0)
            .max(CONTEXT_MAX, { error: `Ask for 0 to ${CONTEXT_MAX} lines of context.` })
            .optional()
            .describe('Lines before and after each match. Requires contains. Default 0.'),
          waitSeconds: z
            .int()
            .min(0)
            .max(WAIT_SECONDS_MAX, { error: `Wait 0 to ${WAIT_SECONDS_MAX} seconds.` })
            .optional()
            .describe(
              'Seconds to collect new lines, answering once limit arrive (matches, with contains). Requires after. ' +
                'Default 0.'
            ),
        },
        outputSchema: mcpOutputAnswerSchema,
      },
      request => this.instanceOutputReadService.read(request, caller)
    );
  }

  private instanceKey() {
    return z.uuid({ error: KEY_MESSAGE }).describe('From list_instances, get_deployment or get_node.');
  }
}
