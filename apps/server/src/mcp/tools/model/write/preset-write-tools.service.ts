import type { McpServer } from '@modelcontextprotocol/server';
import { Injectable } from '@nestjs/common';

import { CreatePresetRequestDto, UpdatePresetRequestDto } from '@libs/dto';

import { ApiKey } from '@/core/api-key/entities/api-key.entity';

import { WriteThrottleService } from '../../../throttle/write-throttle.service';
import { PresetWriteService } from './preset-write.service';

import { McpFields } from '../../../registration/mcp-fields';
import { McpToolProvider } from '../../../registration/mcp-tool-provider';
import { WriteTool } from '../../../registration/write-tool';
import { mcpPresetUpdatedSchema, mcpPresetWrittenSchema } from './schemas/preset-write';

const created = CreatePresetRequestDto.shape;
const updated = UpdatePresetRequestDto.shape;

@Injectable()
export class PresetWriteToolsService extends McpToolProvider {
  override readonly writes = true;

  private readonly fields = new McpFields();

  constructor(
    private readonly presetWriteService: PresetWriteService,
    private readonly writeThrottleService: WriteThrottleService
  ) {
    super();
  }

  register(server: McpServer, caller: ApiKey): void {
    const tools = new WriteTool(server, caller, this.writeThrottleService);

    tools.register(
      'create_preset',
      {
        title: 'Create preset',
        description: 'Create a preset of backend settings that deployments can share.',
        inputSchema: {
          name: created.name,
          backend: created.backend,
          description: created.description,
          settings: this.fields.settings('get_preset'),
        },
        outputSchema: mcpPresetWrittenSchema,
        destructive: false,
        idempotent: false,
      },
      (create, actor) => this.presetWriteService.create(create, actor)
    );

    tools.register(
      'update_preset',
      {
        title: 'Update preset',
        description:
          'Change the fields given and keep the rest. impact counts the deployments inheriting each changed setting.',
        inputSchema: {
          presetId: this.fields.id('list_presets'),
          name: updated.name.optional(),
          description: updated.description.optional(),
          settings: this.fields.settings('get_preset'),
        },
        outputSchema: mcpPresetUpdatedSchema,
        destructive: true,
        idempotent: true,
      },
      (update, actor) => this.presetWriteService.update(update, actor)
    );
  }
}
