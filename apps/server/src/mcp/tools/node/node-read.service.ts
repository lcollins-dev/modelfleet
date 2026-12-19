import { Injectable } from '@nestjs/common';

import { GpuDeviceMetrics, HostResources } from '@libs/agent-protocol';
import { NodeState } from '@libs/dto';

import { Gpu } from '@/core/gpu/entities/gpu.entity';
import { Instance } from '@/core/instance/entities/instance.entity';
import { Node } from '@/core/node/entities/node.entity';

import { InstanceReadService } from '../instance/instance-read.service';
import { GpuService } from '@/core/gpu/gpu.service';
import { InstanceService } from '@/core/instance/instance.service';
import { VramLedgerService } from '@/core/ledger/vram-ledger.service';
import { NodeService } from '@/core/node/node.service';
import { INodeTelemetry, TelemetryService } from '@/core/telemetry/telemetry.service';

import { McpFormat } from '../../common/mcp-format';
import { IMcpPage } from '../../common/types/mcp-page';
import { McpGpu, McpHost, McpNode, McpNodeRow } from './schemas/node';

const NODE_INSTANCES_MAX = 20;
const PROCESSES_MAX = 20;
const MODEL_DIRECTORIES_MAX = 20;
const TELEMETRY_ERRORS_MAX = 10;
const PATH_MAX_LENGTH = 200;

export interface INodeFilter {
  search?: string;
  state?: NodeState[];
  page: number;
  pageSize: number;
}

@Injectable()
export class NodeReadService {
  constructor(
    private readonly format: McpFormat,
    private readonly instanceReadService: InstanceReadService,
    private readonly nodeService: NodeService,
    private readonly gpuService: GpuService,
    private readonly telemetryService: TelemetryService,
    private readonly vramLedgerService: VramLedgerService,
    private readonly instanceService: InstanceService
  ) {}

  async page(filter: INodeFilter): Promise<IMcpPage<McpNodeRow>> {
    const [nodes, total] = await this.nodeService.findAndCount(
      { search: filter.search === '' ? undefined : filter.search, states: filter.state },
      filter.pageSize * (filter.page - 1),
      filter.pageSize
    );
    const gpusByNodeId = Map.groupBy(await this.gpuService.findAll(), gpu => gpu.nodeId);

    return this.format.page(
      nodes.map(node => this.row(node, gpusByNodeId.get(node.id) ?? [])),
      total,
      filter.page,
      filter.pageSize
    );
  }

  async node(nodeId: number): Promise<McpNode> {
    const node = await this.nodeService.findWithThrow(nodeId);
    const gpus = await this.gpuService.findByNodeId(nodeId);
    const instances = await this.instanceService.findByNodeId(nodeId);
    const telemetry = this.telemetryService.getTelemetry(nodeId);
    const metricsByDeviceKey = new Map((telemetry?.devices ?? []).map(metrics => [metrics.deviceKey, metrics]));
    const deploymentNames = this.deploymentNamesOf(instances);
    const summaries = await this.instanceReadService.summaries(instances, NODE_INSTANCES_MAX);

    return {
      ...this.row(node, gpus),
      description: this.format.text(node.description),
      enabled: node.enabled,
      createdDate: this.format.date(node.createdDate),
      telemetry: {
        state: telemetry?.telemetryState ?? null,
        capturedAt: telemetry === null ? null : telemetry.capturedAt,
        host: telemetry === null ? null : this.host(telemetry.host),
        errors: telemetry === null ? [] : this.telemetryErrors(telemetry),
      },
      gpuHeadroomGiB: this.format.gib(this.vramLedgerService.headroomFor(nodeId)),
      gpus: gpus.map(gpu => this.gpu(gpu, metricsByDeviceKey.get(gpu.deviceKey) ?? null, deploymentNames)),
      instances: summaries.list,
      instancesOmitted: summaries.omitted,
    };
  }

  row(node: Node, gpus: Gpu[]): McpNodeRow {
    return {
      id: node.id,
      name: node.name,
      state: this.nodeService.getState(node),
      unavailableReason: this.nodeService.getUnavailableReason(node),
      lastSeenDate: this.format.date(node.lastSeenDate),
      agentVersion: node.agentVersion,
      gpuCount: gpus.length,
      vramTotalGiB: this.format.gib(this.format.total(gpus.map(gpu => gpu.memoryTotalBytes))),
    };
  }

  private gpu(gpu: Gpu, metrics: GpuDeviceMetrics | null, deploymentNames: Map<string, string>): McpGpu {
    const processes = metrics?.processes ?? [];

    return {
      deviceKey: gpu.deviceKey,
      index: gpu.index ?? metrics?.index ?? null,
      name: gpu.name,
      vendor: gpu.vendor,
      vramTotalGiB: this.format.gib(gpu.memoryTotalBytes),
      vramUsedGiB: this.format.gib(metrics?.memoryUsedBytes),
      utilisationPercent: metrics?.utilisationPercent ?? null,
      temperatureC: metrics?.temperatureC ?? null,
      powerDrawWatts: metrics?.powerDrawWatts ?? null,
      processes: processes.slice(0, PROCESSES_MAX).map(process => ({
        deploymentName: deploymentNames.get(process.instanceKey ?? '') ?? null,
        usedGiB: this.format.gib(process.usedBytes),
      })),
      processesOmitted: Math.max(processes.length - PROCESSES_MAX, 0),
    };
  }

  private host(host: HostResources): McpHost {
    return {
      cpuModel: this.format.text(host.cpuModel),
      cpuCount: host.cpuCount,
      loadAverage1m: host.loadAverage1m,
      memoryTotalGiB: this.format.gib(host.memoryTotalBytes),
      memoryFreeGiB: this.format.gib(host.memoryFreeBytes),
      modelDirectories: (host.modelDirectories ?? []).slice(0, MODEL_DIRECTORIES_MAX).map(directory => ({
        path: this.format.text(directory.path, PATH_MAX_LENGTH),
        freeGiB: this.format.gib(directory.freeBytes),
        totalGiB: this.format.gib(directory.totalBytes),
      })),
    };
  }

  private telemetryErrors(telemetry: INodeTelemetry): string[] {
    return telemetry.errors
      .slice(0, TELEMETRY_ERRORS_MAX)
      .map(error => this.format.text(`${error.scope}: ${error.message}`) ?? '');
  }

  private deploymentNamesOf(instances: Instance[]): Map<string, string> {
    const names = new Map<string, string>();

    for (const instance of instances) {
      if (instance.deployment !== undefined) {
        names.set(instance.instanceKey, instance.deployment.name);
      }
    }

    return names;
  }
}
