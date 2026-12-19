import type { McpServer } from '@modelcontextprotocol/server';
import { Injectable } from '@nestjs/common';
import { z } from 'zod';

import { CreateDeploymentRequestDto, UpdateDeploymentRequestDto } from '@libs/dto';

import { ApiKey } from '@/core/api-key/entities/api-key.entity';

import { WriteThrottleService } from '../../../throttle/write-throttle.service';
import { DeploymentWriteService } from './deployment-write.service';

import { McpFields } from '../../../registration/mcp-fields';
import { McpToolProvider } from '../../../registration/mcp-tool-provider';
import { WriteTool } from '../../../registration/write-tool';
import {
  mcpDeploymentEnabledSchema,
  mcpDeploymentRestartedSchema,
  mcpDeploymentStartedSchema,
  mcpDeploymentStoppedSchema,
  mcpDeploymentUpdatedSchema,
  mcpDeploymentWrittenSchema,
} from './schemas/deployment-write';

const created = CreateDeploymentRequestDto.shape;
const updated = UpdateDeploymentRequestDto.shape;

@Injectable()
export class DeploymentWriteToolsService extends McpToolProvider {
  override readonly writes = true;

  private readonly fields = new McpFields();

  constructor(
    private readonly deploymentWriteService: DeploymentWriteService,
    private readonly writeThrottleService: WriteThrottleService
  ) {
    super();
  }

  register(server: McpServer, caller: ApiKey): void {
    const tools = new WriteTool(server, caller, this.writeThrottleService);
    const deploymentId = this.fields.id('list_deployments');

    tools.register(
      'create_deployment',
      {
        title: 'Create deployment',
        description: 'Create a deployment. Give a presetId or a backend. settings must place it on a node.',
        inputSchema: {
          name: created.name,
          modelId: this.fields.id('list_models'),
          presetId: this.fields.id('list_presets').optional(),
          backend: created.backend,
          activationPolicy: created.activationPolicy,
          description: created.description,
          settings: this.fields.settings('get_deployment'),
        },
        outputSchema: mcpDeploymentWrittenSchema,
        destructive: false,
        idempotent: false,
      },
      (create, actor) => this.deploymentWriteService.create(create, actor)
    );

    tools.register(
      'update_deployment',
      {
        title: 'Update deployment',
        description:
          'Change the fields given and keep the rest. Settings that need a relaunch apply on restart_deployment.',
        inputSchema: {
          deploymentId,
          name: updated.name.optional(),
          modelId: this.fields.id('list_models').optional(),
          presetId: this.fields.id('list_presets').nullable().optional().describe('From list_presets. null for none.'),
          backend: updated.backend,
          activationPolicy: updated.activationPolicy.optional(),
          description: updated.description.optional(),
          settings: this.fields.settings('get_deployment'),
        },
        outputSchema: mcpDeploymentUpdatedSchema,
        destructive: true,
        idempotent: true,
      },
      (update, actor) => this.deploymentWriteService.update(update, actor)
    );

    tools.register(
      'set_deployment_enabled',
      {
        title: 'Enable or disable deployment',
        description: 'A disabled deployment is stopped and cannot start.',
        inputSchema: { deploymentId, enabled: z.boolean() },
        outputSchema: mcpDeploymentEnabledSchema,
        destructive: true,
        idempotent: true,
      },
      ({ deploymentId: id, enabled }, actor) => this.deploymentWriteService.setEnabled(id, enabled, actor)
    );

    tools.register(
      'start_deployment',
      {
        title: 'Start deployment',
        description: 'Start instances on the nodes its placement names that have room. Never stops another deployment.',
        inputSchema: { deploymentId },
        outputSchema: mcpDeploymentStartedSchema,
        destructive: false,
        idempotent: true,
      },
      ({ deploymentId: id }, actor) => this.deploymentWriteService.start(id, actor)
    );

    tools.register(
      'stop_deployment',
      {
        title: 'Stop deployment',
        description: 'Stop every instance of a deployment.',
        inputSchema: { deploymentId },
        outputSchema: mcpDeploymentStoppedSchema,
        destructive: true,
        idempotent: true,
      },
      ({ deploymentId: id }, actor) => this.deploymentWriteService.stop(id, actor)
    );

    tools.register(
      'restart_deployment',
      {
        title: 'Restart deployment',
        description: 'Relaunch the instances still on older settings, one at a time. Current ones keep running.',
        inputSchema: { deploymentId },
        outputSchema: mcpDeploymentRestartedSchema,
        destructive: true,
        idempotent: true,
      },
      ({ deploymentId: id }, actor) => this.deploymentWriteService.restart(id, actor)
    );
  }
}
