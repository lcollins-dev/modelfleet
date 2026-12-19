import { z } from 'zod';

import { TelemetryState } from '@libs/agent-protocol';
import { NodeState } from '@libs/dto';

import { McpAnswerFields } from '../../../common/schemas/mcp-answer-fields';
import { mcpInstanceSchema } from '../../instance/schemas/instance';

const answer = new McpAnswerFields();

export const mcpNodeRowSchema = z.object({
  id: z.number(),
  name: z.string(),
  state: z.enum(NodeState),
  unavailableReason: z.string().nullable(),
  lastSeenDate: answer.date(),
  agentVersion: z.string().nullable(),
  gpuCount: z.number(),
  vramTotalGiB: answer.gib(),
});
export type McpNodeRow = z.infer<typeof mcpNodeRowSchema>;

export const mcpNodePageSchema = answer.page(mcpNodeRowSchema);

export const mcpGpuSchema = z.object({
  deviceKey: z.string(),
  index: z.number().nullable(),
  name: z.string().nullable(),
  vendor: z.string(),
  vramTotalGiB: answer.gib(),
  vramUsedGiB: answer.gib(),
  utilisationPercent: z.number().nullable(),
  temperatureC: z.number().nullable(),
  powerDrawWatts: z.number().nullable(),
  processes: z.array(z.object({ deploymentName: z.string().nullable(), usedGiB: answer.gib() })),
  processesOmitted: z.number(),
});
export type McpGpu = z.infer<typeof mcpGpuSchema>;

export const mcpHostSchema = z.object({
  cpuModel: z.string().nullable(),
  cpuCount: z.number(),
  loadAverage1m: z.number().nullable(),
  memoryTotalGiB: answer.gib(),
  memoryFreeGiB: answer.gib(),
  modelDirectories: z.array(z.object({ path: z.string().nullable(), freeGiB: answer.gib(), totalGiB: answer.gib() })),
});
export type McpHost = z.infer<typeof mcpHostSchema>;

export const mcpNodeSchema = mcpNodeRowSchema.extend({
  description: z.string().nullable(),
  enabled: z.boolean(),
  createdDate: answer.date(),
  telemetry: z
    .object({
      state: z.enum(TelemetryState).nullable(),
      capturedAt: answer.date(),
      host: mcpHostSchema.nullable(),
      errors: z.array(z.string()),
    })
    .describe('Live figures are null without telemetry.'),
  gpuHeadroomGiB: answer.gib().describe('VRAM that placement keeps free on each GPU.'),
  gpus: z.array(mcpGpuSchema).describe('Live figures are null without telemetry.'),
  instances: z.array(mcpInstanceSchema),
  instancesOmitted: z.number(),
});
export type McpNode = z.infer<typeof mcpNodeSchema>;
