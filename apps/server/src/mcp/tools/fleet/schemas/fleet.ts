import { z } from 'zod';

import { McpAnswerFields } from '../../../common/schemas/mcp-answer-fields';
import { mcpNodeRowSchema } from '../../node/schemas/node';

const answer = new McpAnswerFields();

const countsSchema = z.record(z.string(), z.number());

const mcpOverviewNodeSchema = mcpNodeRowSchema.extend({
  vramUsedGiB: answer.gib().describe('Null without a telemetry reading.'),
});

export const mcpFleetOverviewSchema = z.object({
  readAt: answer.date(),
  nodes: countsSchema,
  gpus: z.object({ total: z.number(), vramTotalGiB: answer.gib() }),
  deployments: countsSchema,
  instances: countsSchema,
  models: z.number(),
  downloads: countsSchema,
  lastDay: z
    .object({ warnings: z.number(), errors: z.number() })
    .describe('Warning and error events in the last 24 hours.'),
  nodeList: z.array(mcpOverviewNodeSchema),
  nodesOmitted: z.number(),
});
export type McpFleetOverview = z.infer<typeof mcpFleetOverviewSchema>;
