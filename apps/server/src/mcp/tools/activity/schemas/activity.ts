import { z } from 'zod';

import { DownloadState, DownloadTargetState, EventSeverity } from '@libs/dto';

import { McpAnswerFields } from '../../../common/schemas/mcp-answer-fields';

const answer = new McpAnswerFields();

export const mcpEventSchema = z.object({
  id: z.number(),
  type: z.string(),
  severity: z.enum(EventSeverity),
  actor: z.string().nullable().describe('"<type> <name> (<id>)", or "<type> <id>" once deleted.'),
  subject: z.string().nullable().describe('Same format as actor.'),
  message: z.string().nullable(),
  detail: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])),
  createdDate: answer.date(),
});
export type McpEvent = z.infer<typeof mcpEventSchema>;

export const mcpEventPageSchema = answer.page(mcpEventSchema);

export const mcpDownloadSchema = z.object({
  id: z.number(),
  source: z.string(),
  repository: z.string(),
  revision: z.string(),
  directory: z.string(),
  state: z.enum(DownloadState),
  fileCount: z.number(),
  totalGiB: answer.gib(),
  targets: z.array(
    z.object({
      nodeId: z.number(),
      nodeName: z.string().nullable(),
      state: z.enum(DownloadTargetState),
      modelDirectory: z.string().nullable(),
      message: z.string().nullable(),
      settledDate: answer.date(),
    })
  ),
  targetsOmitted: z.number(),
  createdDate: answer.date(),
});
export type McpDownload = z.infer<typeof mcpDownloadSchema>;

export const mcpDownloadPageSchema = answer.page(mcpDownloadSchema);
