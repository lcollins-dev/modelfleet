import { Injectable } from '@nestjs/common';

import { InstanceState } from '@libs/agent-protocol';
import { DownloadState, EventSeverity, NodeState } from '@libs/dto';

import { Gpu } from '@/core/gpu/entities/gpu.entity';

import { DeploymentStateService } from '../deployment/deployment-state.service';
import { NodeReadService } from '../node/node-read.service';
import { DeploymentService } from '@/core/deployment/deployment.service';
import { DownloadService } from '@/core/download/download.service';
import { EventService } from '@/core/event/event.service';
import { GpuService } from '@/core/gpu/gpu.service';
import { InstanceService } from '@/core/instance/instance.service';
import { ModelService } from '@/core/model/model.service';
import { NodeService } from '@/core/node/node.service';
import { TelemetryService } from '@/core/telemetry/telemetry.service';

import { McpFormat } from '../../common/mcp-format';
import { READABLE_EVENT_TYPES } from '../../common/readable-event-types';
import { McpDeploymentState } from '../deployment/schemas/deployment-state';
import { McpFleetOverview } from './schemas/fleet';

export const OVERVIEW_NODES_MAX = 50;

const PROBLEM_WINDOW_MS = 24 * 60 * 60 * 1000;

@Injectable()
export class FleetReadService {
  constructor(
    private readonly format: McpFormat,
    private readonly nodeReadService: NodeReadService,
    private readonly deploymentStateService: DeploymentStateService,
    private readonly nodeService: NodeService,
    private readonly gpuService: GpuService,
    private readonly telemetryService: TelemetryService,
    private readonly instanceService: InstanceService,
    private readonly deploymentService: DeploymentService,
    private readonly modelService: ModelService,
    private readonly downloadService: DownloadService,
    private readonly eventService: EventService
  ) {}

  async overview(): Promise<McpFleetOverview> {
    const nodes = await this.nodeService.findAll();
    const gpus = await this.gpuService.findAll();
    const gpusByNodeId = Map.groupBy(gpus, gpu => gpu.nodeId);
    const instances = await this.instanceService.findAll();
    const instancesByDeploymentId = Map.groupBy(instances, instance => instance.deploymentId);
    const deployments = await this.deploymentService.findAll();
    const [, models] = await this.modelService.findAndCount({}, 0, 1);
    const downloads = await this.downloadService.countByState(undefined);
    const since = new Date(Date.now() - PROBLEM_WINDOW_MS);

    const nodeStates = nodes.map(node => this.nodeService.getState(node));
    const deploymentStates = deployments.map(deployment =>
      this.deploymentStateService.stateOf(deployment, instancesByDeploymentId.get(deployment.id) ?? [])
    );
    const nodeList = nodes.slice(0, OVERVIEW_NODES_MAX).map(node => {
      const nodeGpus = gpusByNodeId.get(node.id) ?? [];

      return {
        ...this.nodeReadService.row(node, nodeGpus),
        vramUsedGiB: this.format.gib(this.vramUsedOn(node.id, nodeGpus)),
      };
    });

    return {
      readAt: this.format.date(new Date()),
      nodes: this.countEach(Object.values(NodeState), nodeStates),
      gpus: {
        total: gpus.length,
        vramTotalGiB: this.format.gib(this.format.total(gpus.map(gpu => gpu.memoryTotalBytes))),
      },
      deployments: this.countEach(Object.values(McpDeploymentState), deploymentStates),
      instances: this.countEach(
        Object.values(InstanceState),
        instances.map(instance => instance.instanceState)
      ),
      models,
      downloads: {
        [DownloadState.ACTIVE]: downloads[DownloadState.ACTIVE],
        [DownloadState.FAILED]: downloads[DownloadState.FAILED],
      },
      lastDay: {
        warnings: await this.countEvents(EventSeverity.WARNING, since),
        errors: await this.countEvents(EventSeverity.ERROR, since),
      },
      nodeList,
      nodesOmitted: Math.max(nodes.length - OVERVIEW_NODES_MAX, 0),
    };
  }

  private vramUsedOn(nodeId: number, gpus: Gpu[]): number | null {
    const telemetry = this.telemetryService.getTelemetry(nodeId);

    if (telemetry === null || gpus.length === 0) {
      return null;
    }

    const used = new Map(telemetry.devices.map(metrics => [metrics.deviceKey, metrics.memoryUsedBytes]));

    return this.format.total(gpus.map(gpu => used.get(gpu.deviceKey) ?? null));
  }

  private countEach(values: string[], seen: string[]): Record<string, number> {
    return Object.fromEntries(values.map(value => [value, seen.filter(item => item === value).length]));
  }

  private async countEvents(severity: EventSeverity, since: Date): Promise<number> {
    const [, total] = await this.eventService.findAndCount(
      { type: READABLE_EVENT_TYPES, severity: [severity], fromDate: since },
      0,
      1
    );

    return total;
  }
}
