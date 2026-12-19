import type { McpServer } from '@modelcontextprotocol/server';
import { Injectable } from '@nestjs/common';
import { z } from 'zod';

import { BackendId } from '@libs/backends';
import { ModelFormat, ModelType } from '@libs/dto';

import { ApiKey } from '@/core/api-key/entities/api-key.entity';

import { ModelReadService } from './model-read.service';

import { REDACTED } from '../../redaction/configuration-redactor';
import { McpFields } from '../../registration/mcp-fields';
import { McpToolProvider } from '../../registration/mcp-tool-provider';
import { ReadTool } from '../../registration/read-tool';
import { mcpModelPageSchema, mcpModelSchema, mcpPresetPageSchema, mcpPresetSchema } from './schemas/model';

@Injectable()
export class ModelToolsService extends McpToolProvider {
  private readonly fields = new McpFields();

  constructor(private readonly modelReadService: ModelReadService) {
    super();
  }

  register(server: McpServer, caller: ApiKey): void {
    const tools = new ReadTool(server, caller);

    tools.register(
      'list_models',
      {
        title: 'List models',
        description: 'Model files on nodes, by name.',
        inputSchema: {
          search: this.fields.search('the model name'),
          type: z.array(z.enum(ModelType)).min(1).optional(),
          format: z.array(z.enum(ModelFormat)).min(1).optional(),
          page: this.fields.page(),
          pageSize: this.fields.pageSize(),
        },
        outputSchema: mcpModelPageSchema,
      },
      filter => this.modelReadService.modelPage(filter)
    );

    tools.register(
      'get_model',
      {
        title: 'Get model',
        description: 'One model, where nodes hold it, and the deployments and presets that use it.',
        inputSchema: { modelId: this.fields.id('list_models or get_deployment') },
        outputSchema: mcpModelSchema,
      },
      ({ modelId }) => this.modelReadService.model(modelId)
    );

    tools.register(
      'list_presets',
      {
        title: 'List presets',
        description: 'Presets by name. A preset shares backend settings across deployments.',
        inputSchema: {
          search: this.fields.search('the preset name and description'),
          backend: z.array(z.enum(BackendId)).min(1).optional(),
          page: this.fields.page(),
          pageSize: this.fields.pageSize(),
        },
        outputSchema: mcpPresetPageSchema,
      },
      filter => this.modelReadService.presetPage(filter)
    );

    tools.register(
      'get_preset',
      {
        title: 'Get preset',
        description: `One preset's settings. ${REDACTED} means set but withheld. list_deployments with presetId lists its users.`,
        inputSchema: { presetId: this.fields.id('list_presets or get_deployment') },
        outputSchema: mcpPresetSchema,
      },
      ({ presetId }) => this.modelReadService.preset(presetId)
    );
  }
}
