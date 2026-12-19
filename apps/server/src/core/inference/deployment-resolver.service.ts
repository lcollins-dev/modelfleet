import { Injectable, InternalServerErrorException, Logger } from '@nestjs/common';

import { BackendId, BackendOperation, OperationDefinition, servesOperation } from '@libs/backends';
import { backendFor, IBackendMapping } from '@libs/backends/runtime';

import { Deployment } from '../deployment/entities/deployment.entity';

import { DeploymentService } from '../deployment/deployment.service';
import { ModelReferenceService } from '../model/model-reference.service';

import { deploymentProblem } from '../model/servable';

export enum ResolutionRefusal {
  UNKNOWN_MODEL = 'unknown-model',
  MISCONFIGURED = 'misconfigured',
  UNSUPPORTED_OPERATION = 'unsupported-operation',
}

export interface IResolvedDeployment {
  deployment: Deployment;
  backend: BackendId;
  capability: OperationDefinition;
  mapping: IBackendMapping;
}

export interface IResolutionResult {
  resolved: IResolvedDeployment | null;
  refusal: ResolutionRefusal | null;
}

@Injectable()
export class DeploymentResolverService {
  private readonly logger = new Logger(DeploymentResolverService.name);

  constructor(
    private readonly deploymentService: DeploymentService,
    private readonly modelReferenceService: ModelReferenceService
  ) {}

  async resolve(name: string, operation: BackendOperation): Promise<IResolutionResult> {
    const deployment = await this.deploymentService.findByName(name);

    if (deployment === null) {
      return { resolved: null, refusal: ResolutionRefusal.UNKNOWN_MODEL };
    }

    return this.resolveDeployment(deployment, operation);
  }

  async findServing(operation: BackendOperation): Promise<IResolvedDeployment[]> {
    const deployments = await this.deploymentService.findAll();
    const results = await Promise.all(deployments.map(deployment => this.resolveDeployment(deployment, operation)));

    return results.flatMap(result => (result.resolved === null ? [] : [result.resolved]));
  }

  private async resolveDeployment(deployment: Deployment, operation: BackendOperation): Promise<IResolutionResult> {
    const model = deployment.model;

    if (model === undefined) {
      this.logger.error(
        { deploymentId: deployment.id },
        'resolveDeployment(): A deployment was read without its model'
      );

      throw new InternalServerErrorException();
    }

    const backend = this.deploymentService.getBackend(deployment);
    const resolvedBackend = backendFor(backend);
    const configuration = this.deploymentService.resolveConfiguration(deployment).configuration;
    const admitted = {
      projectors: await this.modelReferenceService.projectorModalities(backend, configuration),
      configuration,
    };

    if (deploymentProblem(model, backend, admitted) !== null) {
      return { resolved: null, refusal: ResolutionRefusal.MISCONFIGURED };
    }

    const capability = resolvedBackend.definition.operations[operation];

    if (capability === undefined || !servesOperation(resolvedBackend.definition, model.tasks, operation, admitted)) {
      return { resolved: null, refusal: ResolutionRefusal.UNSUPPORTED_OPERATION };
    }

    return { resolved: { deployment, backend, capability, mapping: resolvedBackend.mapping }, refusal: null };
  }
}
