import type { McpServer } from '@modelcontextprotocol/server';
import { Injectable } from '@nestjs/common';

import { ApiKey } from '@/core/api-key/entities/api-key.entity';

import { FleetReadService, OVERVIEW_NODES_MAX } from './fleet-read.service';

import { McpToolProvider } from '../../registration/mcp-tool-provider';
import { ReadTool } from '../../registration/read-tool';
import { mcpFleetOverviewSchema } from './schemas/fleet';

@Injectable()
export class FleetToolsService extends McpToolProvider {
  constructor(private readonly fleetReadService: FleetReadService) {
    super();
  }

  register(server: McpServer, caller: ApiKey): void {
    new ReadTool(server, caller).register(
      'get_fleet_overview',
      {
        title: 'Get fleet overview',
        description: `Counts by state across the fleet, and up to ${OVERVIEW_NODES_MAX} nodes with VRAM use.`,
        inputSchema: {},
        outputSchema: mcpFleetOverviewSchema,
      },
      () => this.fleetReadService.overview()
    );
  }
}
