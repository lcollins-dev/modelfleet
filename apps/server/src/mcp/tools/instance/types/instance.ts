import type { InstanceState } from '@libs/agent-protocol';

import type { Deployment } from '@/core/deployment/entities/deployment.entity';
import type { Instance } from '@/core/instance/entities/instance.entity';
import type { Node } from '@/core/node/entities/node.entity';

import type { McpInstance } from '../schemas/instance';

export interface IMcpInstanceList {
  list: McpInstance[];
  omitted: number;
}

export interface IInstanceFilter {
  state?: InstanceState[];
  deploymentId?: number;
  nodeId?: number;
  onOlderSettings?: boolean;
  page: number;
  pageSize: number;
}

export interface IReadInstance {
  instance: Instance;
  deployment: Deployment;
  node: Node;
}

export interface IOutputReadRequest {
  instanceKey: string;
  limit: number;
  after?: string;
  contains?: string;
  context?: number;
  waitSeconds?: number;
}
