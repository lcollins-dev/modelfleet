import { Injectable } from '@nestjs/common';

import { Deployment } from '@/core/deployment/entities/deployment.entity';
import { Instance } from '@/core/instance/entities/instance.entity';

import { InstanceReadService } from '../instance/instance-read.service';
import { DeploymentStateService } from './deployment-state.service';
import { DeploymentService } from '@/core/deployment/deployment.service';
import { InstanceService } from '@/core/instance/instance.service';
import { DeploymentSupervisorService } from '@/core/supervisor/deployment-supervisor.service';

import { McpFormat } from '../../common/mcp-format';
import { IMcpPage } from '../../common/types/mcp-page';
import { ConfigurationRedactor } from '../../redaction/configuration-redactor';
import { OutputScrubber } from '../../redaction/output-scrubber';
import { McpDeployment, McpDeploymentRow } from './schemas/deployment';
import { McpDeploymentState } from './schemas/deployment-state';

const INSTANCES_MAX = 20;
const DESCRIPTION_MAX_LENGTH = 200;

export interface IDeploymentFilter {
  search?: string;
  state?: McpDeploymentState[];
  presetId?: number;
  page: number;
  pageSize: number;
}

@Injectable()
export class DeploymentReadService {
  constructor(
    private readonly format: McpFormat,
    private readonly redactor: ConfigurationRedactor,
    private readonly scrubber: OutputScrubber,
    private readonly deploymentStateService: DeploymentStateService,
    private readonly instanceReadService: InstanceReadService,
    private readonly deploymentService: DeploymentService,
    private readonly instanceService: InstanceService,
    private readonly deploymentSupervisorService: DeploymentSupervisorService
  ) {}

  /** A state is read from each deployment's instances, so the filter reads every match and pages in memory. */
  async page(filter: IDeploymentFilter): Promise<IMcpPage<McpDeploymentRow>> {
    const deployments = await this.deploymentService.findAll({
      search: filter.search === '' ? undefined : filter.search,
      presetId: filter.presetId,
    });
    const instancesByDeploymentId = Map.groupBy(
      await this.instanceService.findAll(),
      instance => instance.deploymentId
    );
    const rows = deployments
      .map(deployment => this.row(deployment, instancesByDeploymentId.get(deployment.id) ?? []))
      .filter(row => filter.state === undefined || filter.state.some(wanted => wanted === row.state));
    const start = filter.pageSize * (filter.page - 1);

    return this.format.page(rows.slice(start, start + filter.pageSize), rows.length, filter.page, filter.pageSize);
  }

  /** The effective configuration alone, redacted: the authored document can carry what redaction would miss. */
  async deployment(deploymentId: number): Promise<McpDeployment> {
    const deployment = await this.deploymentService.findWithThrow(deploymentId);
    const instances = await this.instanceService.findByDeploymentId(deploymentId);
    const facts = this.deploymentSupervisorService.factsFor(deployment, instances);
    const summaries = await this.instanceReadService.summaries(instances, INSTANCES_MAX);
    const effective = this.deploymentService.resolveConfiguration(deployment);
    const lastLaunchFailure =
      deployment.lastLaunchFailure === null
        ? null
        : this.scrubber.scrub(
            this.format.plain(deployment.lastLaunchFailure),
            this.scrubber.knownSecretsOf(deployment)
          );

    return {
      ...this.row(deployment, instances),
      description: this.format.text(deployment.description),
      problem: this.format.text(await this.deploymentService.problemOfSaved(deployment)),
      lastUsedDate: this.format.date(deployment.lastUsedDate),
      launchFailures: deployment.launchFailures,
      lastLaunchFailure: this.format.text(lastLaunchFailure),
      lastLaunchFailureDate: this.format.date(deployment.lastLaunchFailureDate),
      givenUp: facts.enabled && facts.givenUp,
      inFlight: facts.inFlight,
      createdDate: this.format.date(deployment.createdDate),
      updatedDate: this.format.date(deployment.updatedDate),
      instanceList: summaries.list,
      instancesOmitted: summaries.omitted,
      configuration: this.redactor.entries(effective.backend, effective.entries),
    };
  }

  /** Needs the model and preset relations loaded. */
  private row(deployment: Deployment, instances: Instance[]): McpDeploymentRow {
    return {
      id: deployment.id,
      name: deployment.name,
      state: this.deploymentStateService.stateOf(deployment, instances),
      enabled: deployment.enabled,
      modelId: deployment.modelId,
      modelName: deployment.model?.label ?? null,
      backend: this.deploymentService.getBackend(deployment),
      presetId: deployment.presetId,
      presetName: deployment.preset?.name ?? null,
      activationPolicy: deployment.activationPolicy,
      instances: this.deploymentStateService.instanceCounts(instances),
      description: this.format.text(deployment.description, DESCRIPTION_MAX_LENGTH),
    };
  }
}
