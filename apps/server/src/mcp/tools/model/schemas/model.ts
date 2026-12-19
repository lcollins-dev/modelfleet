import { z } from 'zod';

import { NodeState } from '@libs/dto';

import { McpAnswerFields } from '../../../common/schemas/mcp-answer-fields';
import { mcpConfigurationSchema } from '../../../redaction/schemas/mcp-configuration';

const answer = new McpAnswerFields();

export const mcpModelRowSchema = z.object({
  id: z.number(),
  name: z.string(),
  format: z.string(),
  type: z.string(),
  tasks: z.array(z.string()),
  quantisation: z.string().nullable(),
  sizeGiB: answer.gib(),
  licence: z.string().nullable(),
  nodeCount: z.number(),
});
export type McpModelRow = z.infer<typeof mcpModelRowSchema>;

export const mcpModelPageSchema = answer.page(mcpModelRowSchema);

export const mcpModelSchema = mcpModelRowSchema.extend({
  fingerprint: z.string(),
  shardCount: z.number(),
  modalities: z.array(z.string()),
  architecture: z.string().nullable(),
  contextLength: z.number().nullable(),
  parameterCount: z.number().nullable(),
  availability: z.array(
    z.object({
      nodeId: z.number(),
      nodeName: z.string().nullable(),
      nodeState: z.enum(NodeState).nullable(),
      path: z.string(),
      lastConfirmedDate: answer.date(),
    })
  ),
  availabilityOmitted: z.number(),
  usedBy: z.array(z.object({ kind: z.string(), name: z.string() })),
  createdDate: answer.date(),
});
export type McpModel = z.infer<typeof mcpModelSchema>;

export const mcpPresetRowSchema = z.object({
  id: z.number(),
  name: z.string(),
  backend: z.string(),
  description: z.string().nullable(),
  deployments: z.number(),
  updatedDate: answer.date(),
});
export type McpPresetRow = z.infer<typeof mcpPresetRowSchema>;

export const mcpPresetPageSchema = answer.page(mcpPresetRowSchema);

export const mcpPresetSchema = mcpPresetRowSchema.extend({ configuration: mcpConfigurationSchema });
export type McpPreset = z.infer<typeof mcpPresetSchema>;
