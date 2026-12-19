import { z } from 'zod';

export enum McpDeploymentState {
  RUNNING = 'running',
  STOPPED = 'stopped',
  FAILING = 'failing',
  DISABLED = 'disabled',
}

export const mcpDeploymentStateSchema = z
  .enum(McpDeploymentState)
  .describe(
    'disabled: turned off. failing: a failed instance or a counted launch failure. running: an instance starting or ' +
      'ready. Otherwise stopped.'
  );
