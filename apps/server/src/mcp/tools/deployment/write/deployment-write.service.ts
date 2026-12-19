import { ArgumentMetadata, Injectable } from '@nestjs/common';

import { BackendId } from '@libs/backends';
import { ActivationPolicy, AuthoredDocument, CreateDeploymentRequestDto, UpdateDeploymentRequestDto } from '@libs/dto';

import { ZodPipe } from '@/common/pipes/zod.pipe';

import { Deployment } from '@/core/deployment/entities/deployment.entity';

import { DeploymentReadService } from '../deployment-read.service';
import { DeploymentStateService } from '../deployment-state.service';
import { DeploymentService } from '@/core/deployment/deployment.service';
import { IEventActor } from '@/core/event/event.service';
import { InstanceService } from '@/core/instance/instance.service';
import { NodeService } from '@/core/node/node.service';
import { PresetService } from '@/core/preset/preset.service';
import { DeploymentSupervisorService } from '@/core/supervisor/deployment-supervisor.service';

import { McpFormat } from '../../../common/mcp-format';
import { RedactedEdits, SettingsEdits } from '../../../redaction/redacted-edits';
import {
  McpDeploymentEnabled,
  McpDeploymentRestarted,
  McpDeploymentStarted,
  McpDeploymentStopped,
  McpDeploymentUpdated,
  McpDeploymentWritten,
} from './schemas/deployment-write';

const LIST_MAX = 50;
const PROBLEM_MAX_LENGTH = 300;

const STARTED_NOTE =
  'Instances come up in the background. Follow them with get_instance, and read_instance_output if one fails.';
const NOTHING_STARTED_NOTE =
  'Nothing started. get_deployment explains placement, or ask the user to make room in the console.';
const ALWAYS_STOPPED_NOTE = 'An always deployment starts again on its own. Disable it to keep it down.';
const RESTART_REQUESTED_NOTE = 'Instances on older settings relaunch one at a time.';
const NOTHING_TO_RESTART_NOTE = 'Every instance runs the current settings or is already waiting to relaunch.';

const BODY: ArgumentMetadata = { type: 'body' };

export interface IDeploymentCreate {
  name: string;
  modelId: number;
  presetId?: number;
  backend?: BackendId | null;
  activationPolicy: ActivationPolicy;
  description?: string | null;
  settings?: SettingsEdits;
}

export interface IDeploymentUpdate {
  deploymentId: number;
  name?: string;
  modelId?: number;

  /** Null leaves the deployment on no preset. */
  presetId?: number | null;

  backend?: BackendId | null;
  activationPolicy?: ActivationPolicy;
  description?: string;
  settings?: SettingsEdits;
}

/**
 * Changes deployments for an agent through the same core writes and request rules as the console. A field the agent
 * leaves out keeps its stored value, and settings are applied as edits to the stored YAML.
 */
@Injectable()
export class DeploymentWriteService {
  private readonly redactedEdits = new RedactedEdits();

  private readonly createPipe = new ZodPipe(CreateDeploymentRequestDto);

  private readonly updatePipe = new ZodPipe(UpdateDeploymentRequestDto);

  constructor(
    private readonly format: McpFormat,
    private readonly deploymentReadService: DeploymentReadService,
    private readonly deploymentStateService: DeploymentStateService,
    private readonly deploymentService: DeploymentService,
    private readonly presetService: PresetService,
    private readonly instanceService: InstanceService,
    private readonly nodeService: NodeService,
    private readonly deploymentSupervisorService: DeploymentSupervisorService
  ) {}

  async create(create: IDeploymentCreate, actor: IEventActor): Promise<McpDeploymentWritten> {
    const presetId = create.presetId ?? null;
    const preset = presetId === null ? null : await this.presetService.findWithThrow(presetId);
    const backend = preset === null ? (create.backend ?? null) : preset.backend;
    const edits = this.redactedEdits.toDocumentEdits(backend, create.settings ?? {}, {}, preset?.configuration ?? {});

    const request = this.createPipe.transform(
      {
        name: create.name,
        modelId: create.modelId,
        presetId,
        backend: create.backend ?? null,
        activationPolicy: create.activationPolicy,
        description: create.description ?? null,
        document: new AuthoredDocument('').withEdits(edits),
      },
      BODY
    );

    const deployment = await this.deploymentService.create(
      {
        name: request.name,
        modelId: request.modelId,
        presetId: request.presetId ?? null,
        backend: request.backend ?? null,
        activationPolicy: request.activationPolicy,
        description: request.description ?? '',
        document: request.document,
      },
      actor
    );

    return { deployment: await this.deploymentReadService.deployment(deployment.id) };
  }

  /** Swapping to no preset keeps the backend the deployment runs on, unless another is given. */
  async update(update: IDeploymentUpdate, actor: IEventActor): Promise<McpDeploymentUpdated> {
    const stored = await this.deploymentService.findWithThrow(update.deploymentId);
    const presetId = update.presetId === undefined ? stored.presetId : update.presetId;
    const backend =
      presetId === null ? (update.backend ?? this.deploymentService.getBackend(stored)) : (update.backend ?? null);
    const preset = presetId === null ? null : await this.presetService.findWithThrow(presetId);
    const edits = this.redactedEdits.toDocumentEdits(
      preset === null ? backend : preset.backend,
      update.settings ?? {},
      stored.configuration,
      preset?.configuration ?? {}
    );

    const request = this.updatePipe.transform(
      {
        name: update.name ?? stored.name,
        modelId: update.modelId ?? stored.modelId,
        presetId,
        backend,
        activationPolicy: update.activationPolicy ?? stored.activationPolicy,
        description: update.description ?? stored.description ?? '',
        document: new AuthoredDocument(stored.document).withEdits(edits),
      },
      BODY
    );
    const definition = {
      name: request.name,
      modelId: request.modelId,
      presetId: request.presetId ?? null,
      backend: request.backend ?? null,
      activationPolicy: request.activationPolicy,
      description: request.description,
      document: request.document,
    };

    const swap = await this.deploymentService.previewPresetSwap(stored.id, definition);

    await this.deploymentService.update(stored.id, definition, actor);

    return {
      deployment: await this.deploymentReadService.deployment(stored.id),
      droppedSettings: swap.droppedKeys,
    };
  }

  async setEnabled(deploymentId: number, enabled: boolean, actor: IEventActor): Promise<McpDeploymentEnabled> {
    await this.deploymentService.setEnabled(deploymentId, enabled, actor);

    const deployment = await this.deploymentService.findWithThrow(deploymentId);
    const instances = await this.instanceService.findByDeploymentId(deploymentId);

    return {
      ...this.named(deployment),
      enabled: deployment.enabled,
      state: this.deploymentStateService.stateOf(deployment, instances),
    };
  }

  /** Never evicts another deployment, since the agent sees no placement preview to confirm one against. */
  async start(deploymentId: number, actor: IEventActor): Promise<McpDeploymentStarted> {
    const outcome = await this.deploymentSupervisorService.startByHand(deploymentId, actor, false);
    const deployment = await this.deploymentService.findWithThrow(deploymentId);
    const nodeNames = await this.nodeService.findNames([
      ...outcome.started.map(instance => instance.nodeId),
      ...outcome.refused.map(placement => placement.nodeId),
    ]);

    return {
      ...this.named(deployment),
      started: outcome.started.slice(0, LIST_MAX).map(instance => ({
        instanceKey: instance.instanceKey,
        nodeName: nodeNames.get(instance.nodeId) ?? '',
      })),
      startedOmitted: Math.max(outcome.started.length - LIST_MAX, 0),
      refused: outcome.refused.slice(0, LIST_MAX).map(placement => ({
        nodeName: nodeNames.get(placement.nodeId) ?? '',
        problem: this.format.text(placement.problem ?? '', PROBLEM_MAX_LENGTH) ?? '',
      })),
      refusedOmitted: Math.max(outcome.refused.length - LIST_MAX, 0),
      note: outcome.started.length > 0 ? STARTED_NOTE : NOTHING_STARTED_NOTE,
    };
  }

  async stop(deploymentId: number, actor: IEventActor): Promise<McpDeploymentStopped> {
    const deployment = await this.deploymentService.findWithThrow(deploymentId);
    const instances = await this.instanceService.findByDeploymentId(deploymentId);

    await this.deploymentSupervisorService.stopByHand(deploymentId, actor);

    return {
      ...this.named(deployment),
      stopped: instances.length,
      note: deployment.activationPolicy === ActivationPolicy.ALWAYS && deployment.enabled ? ALWAYS_STOPPED_NOTE : null,
    };
  }

  async restart(deploymentId: number, actor: IEventActor): Promise<McpDeploymentRestarted> {
    const requested = await this.instanceService.requestRestart(deploymentId, actor);
    const deployment = await this.deploymentService.findWithThrow(deploymentId);

    return {
      ...this.named(deployment),
      requested,
      note: requested ? RESTART_REQUESTED_NOTE : NOTHING_TO_RESTART_NOTE,
    };
  }

  private named(deployment: Deployment): { deploymentId: number; name: string } {
    return { deploymentId: deployment.id, name: deployment.name };
  }
}
