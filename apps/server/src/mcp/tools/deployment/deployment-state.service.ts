import { Injectable } from '@nestjs/common';

import { InstanceState } from '@libs/agent-protocol';

import { Deployment } from '@/core/deployment/entities/deployment.entity';
import { Instance } from '@/core/instance/entities/instance.entity';

import { McpInstanceCounts } from './schemas/deployment';
import { McpDeploymentState } from './schemas/deployment-state';

@Injectable()
export class DeploymentStateService {
  /** A failed instance or a counted launch failure outranks a running one, since it is what an operator acts on. */
  stateOf(deployment: Deployment, instances: Instance[]): McpDeploymentState {
    const counts = this.instanceCounts(instances);

    if (!deployment.enabled) {
      return McpDeploymentState.DISABLED;
    }

    if (counts.failed > 0 || deployment.launchFailures > 0) {
      return McpDeploymentState.FAILING;
    }

    return counts.ready + counts.starting > 0 ? McpDeploymentState.RUNNING : McpDeploymentState.STOPPED;
  }

  instanceCounts(instances: Instance[]): McpInstanceCounts {
    return {
      starting: instances.filter(instance => instance.instanceState === InstanceState.STARTING).length,
      ready: instances.filter(instance => instance.instanceState === InstanceState.READY).length,
      failed: instances.filter(instance => instance.instanceState === InstanceState.FAILED).length,
    };
  }
}
