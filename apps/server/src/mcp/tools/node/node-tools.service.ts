import type { McpServer } from '@modelcontextprotocol/server';
import { Injectable } from '@nestjs/common';
import { z } from 'zod';

import { NodeState } from '@libs/dto';

import { ApiKey } from '@/core/api-key/entities/api-key.entity';

import { NodeReadService } from './node-read.service';

import { McpFields } from '../../registration/mcp-fields';
import { McpToolProvider } from '../../registration/mcp-tool-provider';
import { ReadTool } from '../../registration/read-tool';
import { mcpNodePageSchema, mcpNodeSchema } from './schemas/node';

@Injectable()
export class NodeToolsService extends McpToolProvider {
  private readonly fields = new McpFields();

  constructor(private readonly nodeReadService: NodeReadService) {
    super();
  }

  register(server: McpServer, caller: ApiKey): void {
    const tools = new ReadTool(server, caller);

    tools.register(
      'list_nodes',
      {
        title: 'List nodes',
        description: 'Nodes (GPU machines) by name.',
        inputSchema: {
          search: this.fields.search('the node name and description'),
          state: z.array(z.enum(NodeState)).min(1).optional(),
          page: this.fields.page(),
          pageSize: this.fields.pageSize(),
        },
        outputSchema: mcpNodePageSchema,
      },
      filter => this.nodeReadService.page(filter)
    );

    tools.register(
      'get_node',
      {
        title: 'Get node',
        description:
          'One node with live GPU VRAM, utilisation, temperature and power, host resources and its instances. Live ' +
          'values are null without telemetry.',
        inputSchema: { nodeId: this.fields.id('list_nodes or get_fleet_overview') },
        outputSchema: mcpNodeSchema,
      },
      ({ nodeId }) => this.nodeReadService.node(nodeId)
    );
  }
}
