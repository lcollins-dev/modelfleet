import { Injectable, InternalServerErrorException, Logger, NotFoundException } from '@nestjs/common';

import { Instance } from '@/core/instance/entities/instance.entity';

import { DeploymentStateService } from '../deployment/deployment-state.service';
import { DeploymentService } from '@/core/deployment/deployment.service';
import { GpuService } from '@/core/gpu/gpu.service';
import { InstanceService } from '@/core/instance/instance.service';
import { NodeStateService } from '@/core/node/node-state.service';
import { NodeService } from '@/core/node/node.service';
import { INodeTelemetry, TelemetryService } from '@/core/telemetry/telemetry.service';

import { McpFormat } from '../../common/mcp-format';
import { IMcpPage } from '../../common/types/mcp-page';
import { KnownSecrets } from '../../redaction/known-secrets';
import { OutputScrubber } from '../../redaction/output-scrubber';
import { McpInstance, McpInstanceDetail } from './schemas/instance';
import { IInstanceFilter, IMcpInstanceList, IReadInstance } from './types/instance';

export const INSTANCE_MISSING_MESSAGE = 'No instance has this key. Find one with list_instances.';

const ROW_MESSAGE_MAX_LENGTH = 200;
const DETAIL_MESSAGE_MAX_LENGTH = 512;
const DEVICE_NAME_MAX_LENGTH = 40;
const MS_PER_SECOND = 1000;

@Injectable()
export class InstanceReadService {
  private readonly logger = new Logger(InstanceReadService.name);

  constructor(
    private readonly format: McpFormat,
    private readonly scrubber: OutputScrubber,
    private readonly deploymentStateService: DeploymentStateService,
    private readonly instanceService: InstanceService,
    private readonly deploymentService: DeploymentService,
    private readonly nodeService: NodeService,
    private readonly nodeStateService: NodeStateService,
    private readonly gpuService: GpuService,
    private readonly telemetryService: TelemetryService
  ) {}

  async page(filter: IInstanceFilter): Promise<IMcpPage<McpInstance>> {
    const instances = (await this.candidates(filter))
      .filter(instance => filter.nodeId === undefined || instance.nodeId === filter.nodeId)
      .filter(instance => filter.state === undefined || filter.state.includes(instance.instanceState))
      .filter(
        instance =>
          filter.onOlderSettings === undefined ||
          this.instanceService.isOnOlderSettings(instance) === filter.onOlderSettings
      )
      .toSorted((left, right) => this.byNodeThenAge(left, right));
    const start = filter.pageSize * (filter.page - 1);
    const { list } = await this.summaries(instances.slice(start, start + filter.pageSize), filter.pageSize);

    return this.format.page(list, instances.length, filter.page, filter.pageSize);
  }

  /** Needs the deployment, with its preset, and the node relations loaded. */
  async summaries(instances: Instance[], max: number): Promise<IMcpInstanceList> {
    const gpuNames = new Map((await this.gpuService.findAll()).map(gpu => [gpu.deviceKey, gpu.name]));
    const secrets = new Map<number, KnownSecrets>();

    const list = instances.slice(0, max).map(instance => ({
      instanceKey: instance.instanceKey,
      deploymentId: instance.deploymentId,
      deploymentName: instance.deployment?.name ?? null,
      nodeId: instance.nodeId,
      nodeName: instance.node?.name ?? null,
      state: instance.instanceState,
      devices: instance.pins.gpus.map(
        deviceKey => this.format.text(gpuNames.get(deviceKey) ?? deviceKey, DEVICE_NAME_MAX_LENGTH) ?? deviceKey
      ),
      message: this.format.text(this.scrubbedMessage(instance, secrets), ROW_MESSAGE_MAX_LENGTH),
      exitCode: instance.exitCode,
      onOlderSettings: this.instanceService.isOnOlderSettings(instance),
      restartRequested: instance.restartRequestedDate !== null,
      startedDate: this.format.date(this.nodeStateService.getStartedDate(instance.nodeId, instance.instanceKey)),
      createdDate: this.format.date(instance.createdDate),
    }));

    return { list, omitted: Math.max(instances.length - max, 0) };
  }

  async instance(instanceKey: string): Promise<McpInstanceDetail> {
    const { instance, deployment, node } = await this.findWithThrow(instanceKey);
    const gpuNames = new Map((await this.gpuService.findByNodeId(node.id)).map(gpu => [gpu.deviceKey, gpu.name]));
    const siblings = await this.instanceService.findByDeploymentId(deployment.id);
    const telemetry = this.telemetryService.getTelemetry(node.id);
    const started = this.nodeStateService.getStartedDate(node.id, instanceKey);
    const memory = telemetry?.host.instanceMemory?.find(reading => reading.instanceKey === instanceKey);
    const { list } = await this.summaries([instance], 1);

    return {
      ...list[0],
      message: this.format.text(this.scrubbedMessage(instance, new Map()), DETAIL_MESSAGE_MAX_LENGTH),
      nodeState: this.nodeService.getState(node),
      deploymentState: this.deploymentStateService.stateOf(deployment, siblings),
      backend: this.deploymentService.getBackend(deployment),
      devices: instance.pins.gpus.map(deviceKey => ({
        deviceKey,
        name: this.format.text(gpuNames.get(deviceKey) ?? null, DEVICE_NAME_MAX_LENGTH),
      })),
      vramUsedGiB: this.format.gib(this.vramUsedBy(instanceKey, telemetry)),
      residentMemoryGiB: this.format.gib(memory?.residentBytes ?? null),
      reportedDate: this.format.date(instance.reportedDate),
      readyDate: this.format.date(instance.readyDate),
      restartRequestedDate: this.format.date(instance.restartRequestedDate),
      uptimeSeconds:
        started === null ? null : Math.max(Math.round((Date.now() - started.getTime()) / MS_PER_SECOND), 0),
      configurationRevision: instance.configurationRevision,
      deploymentConfigurationRevision: deployment.configurationRevision,
    };
  }

  async findWithThrow(instanceKey: string): Promise<IReadInstance> {
    const instance = await this.instanceService.findByKey(instanceKey);

    if (instance === null) {
      throw new NotFoundException(INSTANCE_MISSING_MESSAGE);
    }

    const { deployment, node } = instance;

    if (deployment === undefined || node === undefined) {
      this.logger.error({ instanceKey }, 'findWithThrow(): An instance was read without its parties');

      throw new InternalServerErrorException();
    }

    return { instance, deployment, node };
  }

  private byNodeThenAge(left: Instance, right: Instance): number {
    const byNode = (left.node?.name ?? '').localeCompare(right.node?.name ?? '');

    return byNode === 0 ? left.instanceKey.localeCompare(right.instanceKey) : byNode;
  }

  private candidates(filter: IInstanceFilter): Promise<Instance[]> {
    if (filter.deploymentId !== undefined) {
      return this.instanceService.findByDeploymentId(filter.deploymentId);
    }

    return filter.nodeId === undefined
      ? this.instanceService.findAll()
      : this.instanceService.findByNodeId(filter.nodeId);
  }

  /** Fills `secrets`, so each deployment's are resolved once per read. */
  private scrubbedMessage(instance: Instance, secrets: Map<number, KnownSecrets>): string | null {
    if (instance.message === null || instance.deployment === undefined) {
      return null;
    }

    const known = secrets.get(instance.deploymentId) ?? this.scrubber.knownSecretsOf(instance.deployment);

    secrets.set(instance.deploymentId, known);

    return this.scrubber.scrub(this.format.plain(instance.message), known);
  }

  private vramUsedBy(instanceKey: string, telemetry: INodeTelemetry | null): number | null {
    if (telemetry === null) {
      return null;
    }

    return this.format.total(
      telemetry.devices
        .flatMap(device => device.processes)
        .filter(process => process.instanceKey === instanceKey)
        .map(process => process.usedBytes)
    );
  }
}
