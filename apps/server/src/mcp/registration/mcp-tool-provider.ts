import type { McpServer } from '@modelcontextprotocol/server';

import type { ApiKey } from '@/core/api-key/entities/api-key.entity';

/** Every provider extending this, in any module the app imports, has its tools registered on each caller's server. */
export abstract class McpToolProvider {
  /** A provider whose tools change the fleet is registered only for a fleet-write key. */
  readonly writes: boolean = false;

  abstract register(server: McpServer, caller: ApiKey): void;
}
