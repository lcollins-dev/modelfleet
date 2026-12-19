import type { McpServer } from '@modelcontextprotocol/server';
import { Injectable } from '@nestjs/common';
import { z } from 'zod';

import { DownloadState, EventPartyType, EventSeverity, EventType } from '@libs/dto';

import { ApiKey } from '@/core/api-key/entities/api-key.entity';

import { ActivityReadService } from './activity-read.service';

import { READABLE_EVENT_TYPES } from '../../common/readable-event-types';
import { McpFields } from '../../registration/mcp-fields';
import { McpToolProvider } from '../../registration/mcp-tool-provider';
import { ReadTool } from '../../registration/read-tool';
import { mcpDownloadPageSchema, mcpEventPageSchema } from './schemas/activity';

const EVENTS_PAGE_SIZE_MAX = 25;
const DOWNLOADS_PAGE_SIZE_MAX = 20;

const READABLE_TYPE_MESSAGE = `Give event types from: ${READABLE_EVENT_TYPES.join(', ')}.`;

@Injectable()
export class ActivityToolsService extends McpToolProvider {
  private readonly fields = new McpFields();

  constructor(private readonly activityReadService: ActivityReadService) {
    super();
  }

  register(server: McpServer, caller: ApiKey): void {
    const tools = new ReadTool(server, caller);

    tools.register(
      'list_events',
      {
        title: 'List events',
        description: 'Fleet events, newest first.',
        inputSchema: {
          type: this.eventTypes(),
          excludeType: this.eventTypes(),
          severity: z.array(z.enum(EventSeverity)).min(1).optional(),
          subjectType: z.enum(EventPartyType).optional().describe('Filter by subject type.'),
          subjectId: this.fields
            .id('a list or get tool')
            .optional()
            .describe('Filter by subject ID. Requires subjectType.'),
          since: z.iso.datetime({ offset: true }).optional().describe('Events at or after this time.'),
          page: this.fields.page(),
          pageSize: this.fields.pageSize(EVENTS_PAGE_SIZE_MAX),
        },
        outputSchema: mcpEventPageSchema,
      },
      filter => this.activityReadService.eventPage(filter)
    );

    tools.register(
      'list_downloads',
      {
        title: 'List downloads',
        description: 'Model downloads to nodes, newest first.',
        inputSchema: {
          search: this.fields.search('the repository and directory'),
          state: z.enum(DownloadState).optional(),
          page: this.fields.page(),
          pageSize: this.fields.pageSize(DOWNLOADS_PAGE_SIZE_MAX),
        },
        outputSchema: mcpDownloadPageSchema,
      },
      filter => this.activityReadService.downloadPage(filter)
    );
  }

  private eventTypes() {
    return z
      .array(z.enum(EventType).refine(type => READABLE_EVENT_TYPES.includes(type), { error: READABLE_TYPE_MESSAGE }))
      .min(1)
      .optional();
  }
}
