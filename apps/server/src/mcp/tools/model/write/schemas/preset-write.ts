import { z } from 'zod';

import { mcpPresetSchema } from '../../schemas/model';

export const mcpPresetWrittenSchema = z.object({ preset: mcpPresetSchema });
export type McpPresetWritten = z.infer<typeof mcpPresetWrittenSchema>;

export const mcpPresetUpdatedSchema = mcpPresetWrittenSchema.extend({
  impact: z.object({
    deployments: z.number().describe('Deployments using the preset.'),
    affectedDeployments: z.number().describe('Deployments inheriting at least one changed setting.'),
    changedFields: z.array(z.object({ key: z.string(), inheritingDeployments: z.number() })),
    changedFieldsOmitted: z.number(),
  }),
});
export type McpPresetUpdated = z.infer<typeof mcpPresetUpdatedSchema>;
