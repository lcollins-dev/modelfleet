import { z } from 'zod';

import { ConfigurationSource, configurationValue } from '@libs/dto';

import { REDACTED } from '../configuration-redactor';

export const mcpConfigurationEntrySchema = z.object({
  key: z.string(),
  value: configurationValue.describe(`${REDACTED} where set but withheld.`),
  shortened: z.literal(true).optional().describe('value is cut short, or shown as JSON text, to read.'),
  source: z.enum(ConfigurationSource).optional(),
  presetValue: configurationValue.optional().describe("The preset's value, where the deployment overrides it."),
  presetValueShortened: z
    .literal(true)
    .optional()
    .describe('presetValue is cut short, or shown as JSON text, to read.'),
});
export type McpConfigurationEntry = z.infer<typeof mcpConfigurationEntrySchema>;

export const mcpConfigurationSchema = z.object({
  entries: z.array(mcpConfigurationEntrySchema),
  entriesOmitted: z.number(),
});
export type McpConfiguration = z.infer<typeof mcpConfigurationSchema>;
