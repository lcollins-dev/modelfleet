import { z } from 'zod';

import { mcpDeploymentSchema } from '../../schemas/deployment';
import { mcpDeploymentStateSchema } from '../../schemas/deployment-state';

const deploymentNamed = { deploymentId: z.number(), name: z.string() };

export const mcpDeploymentWrittenSchema = z.object({ deployment: mcpDeploymentSchema });
export type McpDeploymentWritten = z.infer<typeof mcpDeploymentWrittenSchema>;

export const mcpDeploymentUpdatedSchema = mcpDeploymentWrittenSchema.extend({
  droppedSettings: z.array(z.string()).describe('Settings the new backend has no field for, removed by the swap.'),
});
export type McpDeploymentUpdated = z.infer<typeof mcpDeploymentUpdatedSchema>;

export const mcpDeploymentEnabledSchema = z.object({
  ...deploymentNamed,
  enabled: z.boolean(),
  state: mcpDeploymentStateSchema,
});
export type McpDeploymentEnabled = z.infer<typeof mcpDeploymentEnabledSchema>;

export const mcpDeploymentStartedSchema = z.object({
  ...deploymentNamed,
  started: z.array(z.object({ instanceKey: z.string(), nodeName: z.string() })),
  startedOmitted: z.number(),
  refused: z.array(z.object({ nodeName: z.string(), problem: z.string() })),
  refusedOmitted: z.number(),
  note: z.string(),
});
export type McpDeploymentStarted = z.infer<typeof mcpDeploymentStartedSchema>;

export const mcpDeploymentStoppedSchema = z.object({
  ...deploymentNamed,
  stopped: z.number(),
  note: z.string().nullable(),
});
export type McpDeploymentStopped = z.infer<typeof mcpDeploymentStoppedSchema>;

export const mcpDeploymentRestartedSchema = z.object({
  ...deploymentNamed,
  requested: z.boolean(),
  note: z.string(),
});
export type McpDeploymentRestarted = z.infer<typeof mcpDeploymentRestartedSchema>;
