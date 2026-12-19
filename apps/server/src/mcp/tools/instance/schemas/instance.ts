import { z } from 'zod';

import { InstanceState } from '@libs/agent-protocol';
import { NodeState } from '@libs/dto';

import { McpAnswerFields } from '../../../common/schemas/mcp-answer-fields';
import { mcpDeploymentStateSchema } from '../../deployment/schemas/deployment-state';

const answer = new McpAnswerFields();

export const mcpInstanceSchema = z.object({
  instanceKey: z.string(),
  deploymentId: z.number(),
  deploymentName: z.string().nullable(),
  nodeId: z.number(),
  nodeName: z.string().nullable(),
  state: z.enum(InstanceState),
  devices: z.array(z.string()).describe('GPU names, or device keys where unnamed.'),
  message: z.string().nullable(),
  exitCode: z.number().nullable(),
  onOlderSettings: z.boolean().describe("Launched from settings older than the deployment's."),
  restartRequested: z.boolean(),
  startedDate: answer.date(),
  createdDate: answer.date(),
});
export type McpInstance = z.infer<typeof mcpInstanceSchema>;

export const mcpInstancePageSchema = answer.page(mcpInstanceSchema);

export const mcpInstanceDetailSchema = mcpInstanceSchema.extend({
  message: z.string().nullable().describe("For a failed launch, the backend's final output."),
  nodeState: z.enum(NodeState),
  deploymentState: mcpDeploymentStateSchema,
  backend: z.string(),
  devices: z.array(z.object({ deviceKey: z.string(), name: z.string().nullable() })),
  vramUsedGiB: answer.gib().describe('Null without a telemetry reading.'),
  residentMemoryGiB: answer.gib().describe('Null without a telemetry reading.'),
  reportedDate: answer.date(),
  readyDate: answer.date(),
  restartRequestedDate: answer.date(),
  uptimeSeconds: z.number().nullable(),
  configurationRevision: z.string(),
  deploymentConfigurationRevision: z.string(),
});
export type McpInstanceDetail = z.infer<typeof mcpInstanceDetailSchema>;

export const mcpOutputHeaderSchema = z.object({
  instanceKey: z.string(),
  deploymentId: z.number(),
  deploymentName: z.string(),
  nodeName: z.string(),
  state: z.enum(InstanceState),
  lines: z.number().describe('Lines in output, context lines included.'),
  reachesStart: z.boolean().describe("The read reached back to the container's first line."),
  more: z.boolean().describe('More lines follow; call again with after=nextCursor.'),
  missedLines: z.boolean().describe('Lines after the cursor were beyond reach and are missing.'),
  cutLines: z.boolean().describe('Older lines were dropped to fit the size limit.'),
  nextCursor: z
    .string()
    .nullable()
    .describe('Pass as after to read on. Null for saved output or when no line was read.'),
  note: z.string().nullable(),
});
export type McpOutputHeader = z.infer<typeof mcpOutputHeaderSchema>;

export const mcpOutputAnswerSchema = mcpOutputHeaderSchema.extend({
  output: z
    .string()
    .describe(
      'One line each: ISO time, then text, with no time for saved output. With contains, " : " marks a match, " - " ' +
        'context and "--" a gap.'
    ),
});
