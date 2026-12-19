import type { McpServer } from '@modelcontextprotocol/server';
import { Injectable } from '@nestjs/common';
import { z } from 'zod';

import { ApiKey } from '@/core/api-key/entities/api-key.entity';

import { DeploymentReadService } from './deployment-read.service';

import { REDACTED } from '../../redaction/configuration-redactor';
import { McpFields } from '../../registration/mcp-fields';
import { McpToolProvider } from '../../registration/mcp-tool-provider';
import { ReadTool } from '../../registration/read-tool';
import { mcpDeploymentPageSchema, mcpDeploymentSchema } from './schemas/deployment';
import { McpDeploymentState } from './schemas/deployment-state';

@Injectable()
export class DeploymentToolsService extends McpToolProvider {
  private readonly fields = new McpFields();

  constructor(private readonly deploymentReadService: DeploymentReadService) {
    super();
  }

  register(server: McpServer, caller: ApiKey): void {
    const tools = new ReadTool(server, caller);

    tools.register(
      'list_deployments',
      {
        title: 'List deployments',
        description:
          'Deployments by name. state: disabled when off; failing ' +
          'with a failed instance or counted launch failure; running when an instance is starting or ready; ' +
          'otherwise stopped.',
        inputSchema: {
          search: this.fields.search('the deployment name and description'),
          state: z.array(z.enum(McpDeploymentState)).min(1).optional(),
          presetId: this.fields.id('list_presets').optional(),
          page: this.fields.page(),
          pageSize: this.fields.pageSize(),
        },
        outputSchema: mcpDeploymentPageSchema,
      },
      filter => this.deploymentReadService.page(filter)
    );

    tools.register(
      'get_deployment',
      {
        title: 'Get deployment',
        description:
          'One deployment with its instances, launch failures and effective settings. Each setting names its source; ' +
          `presetValue is the value an override replaced. ${REDACTED} means set but withheld. problem says only ` +
          'whether the deployment can serve its model; placement refusals are instance.start-refused events.',
        inputSchema: { deploymentId: this.fields.id('list_deployments') },
        outputSchema: mcpDeploymentSchema,
      },
      ({ deploymentId }) => this.deploymentReadService.deployment(deploymentId)
    );
  }
}
