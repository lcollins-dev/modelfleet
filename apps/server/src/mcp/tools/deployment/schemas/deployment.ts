import { z } from 'zod';

import { McpAnswerFields } from '../../../common/schemas/mcp-answer-fields';
import { mcpConfigurationSchema } from '../../../redaction/schemas/mcp-configuration';
import { mcpInstanceSchema } from '../../instance/schemas/instance';
import { mcpDeploymentStateSchema } from './deployment-state';

const answer = new McpAnswerFields();

export const mcpInstanceCountsSchema = z.object({ starting: z.number(), ready: z.number(), failed: z.number() });
export type McpInstanceCounts = z.infer<typeof mcpInstanceCountsSchema>;

export const mcpDeploymentRowSchema = z.object({
  id: z.number(),
  name: z.string(),
  state: mcpDeploymentStateSchema,
  enabled: z.boolean(),
  modelId: z.number(),
  modelName: z.string().nullable(),
  backend: z.string(),
  presetId: z.number().nullable(),
  presetName: z.string().nullable(),
  activationPolicy: z.string(),
  instances: mcpInstanceCountsSchema,
  description: z.string().nullable(),
});
export type McpDeploymentRow = z.infer<typeof mcpDeploymentRowSchema>;

export const mcpDeploymentPageSchema = answer.page(mcpDeploymentRowSchema);

export const mcpDeploymentSchema = mcpDeploymentRowSchema.extend({
  problem: z.string().nullable(),
  lastUsedDate: answer.date(),
  launchFailures: z.number(),
  lastLaunchFailure: z.string().nullable(),
  lastLaunchFailureDate: answer.date(),
  givenUp: z.boolean().describe('Launch retries stopped after repeated failures.'),
  inFlight: z.number().describe('Requests being served now.'),
  createdDate: answer.date(),
  updatedDate: answer.date(),
  instanceList: z.array(mcpInstanceSchema),
  instancesOmitted: z.number(),
  configuration: mcpConfigurationSchema,
});
export type McpDeployment = z.infer<typeof mcpDeploymentSchema>;
