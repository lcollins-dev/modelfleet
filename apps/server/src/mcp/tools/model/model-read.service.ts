import { Injectable } from '@nestjs/common';

import { BackendId } from '@libs/backends';
import { ModelFormat, ModelType } from '@libs/dto';

import { Model } from '@/core/model/entities/model.entity';
import { Preset } from '@/core/preset/entities/preset.entity';

import { DeploymentService } from '@/core/deployment/deployment.service';
import { ModelService } from '@/core/model/model.service';
import { NodeService } from '@/core/node/node.service';
import { PresetService } from '@/core/preset/preset.service';

import { McpFormat } from '../../common/mcp-format';
import { IMcpPage } from '../../common/types/mcp-page';
import { ConfigurationRedactor } from '../../redaction/configuration-redactor';
import { McpModel, McpModelRow, McpPreset, McpPresetRow } from './schemas/model';
import { ModelUsageRegistry } from '@/core/model/model-usage.registry';

const AVAILABILITY_MAX = 50;
const USAGE_MAX = 50;
const DESCRIPTION_MAX_LENGTH = 200;

export interface IModelFilter {
  search?: string;
  type?: ModelType[];
  format?: ModelFormat[];
  page: number;
  pageSize: number;
}

export interface IPresetFilter {
  search?: string;
  backend?: BackendId[];
  page: number;
  pageSize: number;
}

@Injectable()
export class ModelReadService {
  constructor(
    private readonly format: McpFormat,
    private readonly redactor: ConfigurationRedactor,
    private readonly modelService: ModelService,
    private readonly modelUsageRegistry: ModelUsageRegistry,
    private readonly presetService: PresetService,
    private readonly deploymentService: DeploymentService,
    private readonly nodeService: NodeService
  ) {}

  async modelPage(filter: IModelFilter): Promise<IMcpPage<McpModelRow>> {
    const [models, total] = await this.modelService.findAndCount(
      { search: filter.search === '' ? undefined : filter.search, type: filter.type, format: filter.format },
      filter.pageSize * (filter.page - 1),
      filter.pageSize
    );

    return this.format.page(
      models.map(model => this.modelRow(model)),
      total,
      filter.page,
      filter.pageSize
    );
  }

  async model(modelId: number): Promise<McpModel> {
    const model = await this.modelService.findWithThrow(modelId);
    const usage = await this.modelUsageRegistry.findUsage(model.id);
    const availability = (model.availability ?? []).toSorted((left, right) =>
      (left.node?.name ?? '').localeCompare(right.node?.name ?? '')
    );

    return {
      ...this.modelRow(model),
      fingerprint: model.fingerprint,
      shardCount: model.shardCount,
      modalities: model.modalities ?? [],
      architecture: model.ggufMetadata?.architecture ?? model.safetensorsMetadata?.architecture ?? null,
      contextLength: model.ggufMetadata?.contextLength ?? null,
      parameterCount: model.safetensorsMetadata?.parameterCount ?? null,
      availability: availability.slice(0, AVAILABILITY_MAX).map(entry => ({
        nodeId: entry.nodeId,
        nodeName: entry.node?.name ?? null,
        nodeState: entry.node === undefined ? null : this.nodeService.getState(entry.node),
        path: this.format.text(entry.path) ?? '',
        lastConfirmedDate: this.format.date(entry.lastConfirmedDate),
      })),
      availabilityOmitted: Math.max(availability.length - AVAILABILITY_MAX, 0),
      usedBy: usage.slice(0, USAGE_MAX).map(used => ({ kind: used.kind, name: used.name })),
      createdDate: this.format.date(model.createdDate),
    };
  }

  async presetPage(filter: IPresetFilter): Promise<IMcpPage<McpPresetRow>> {
    const [presets, total] = await this.presetService.findAndCount(
      { search: filter.search === '' ? undefined : filter.search, backend: filter.backend },
      filter.pageSize * (filter.page - 1),
      filter.pageSize
    );
    const deployments = await this.deploymentService.countByPreset(presets.map(preset => preset.id));

    return this.format.page(
      presets.map(preset => this.presetRow(preset, deployments.get(preset.id) ?? 0)),
      total,
      filter.page,
      filter.pageSize
    );
  }

  /** The stored configuration alone, redacted: the authored document can carry what redaction would miss. */
  async preset(presetId: number): Promise<McpPreset> {
    const preset = await this.presetService.findWithThrow(presetId);
    const deployments = await this.deploymentService.countByPreset([preset.id]);

    return {
      ...this.presetRow(preset, deployments.get(preset.id) ?? 0),
      description: this.format.text(preset.description),
      configuration: this.redactor.document(preset.backend, preset.configuration),
    };
  }

  /** Needs the availability relation, with each entry's node, loaded. */
  private modelRow(model: Model): McpModelRow {
    return {
      id: model.id,
      name: model.label,
      format: model.format,
      type: model.type,
      tasks: model.tasks,
      quantisation: model.ggufMetadata?.quantisation ?? model.safetensorsMetadata?.dtype ?? null,
      sizeGiB: this.format.gib(model.sizeBytes),
      licence: model.licence === null ? null : (model.licence.name ?? model.licence.id),
      nodeCount: (model.availability ?? []).length,
    };
  }

  private presetRow(preset: Preset, deployments: number): McpPresetRow {
    return {
      id: preset.id,
      name: preset.name,
      backend: preset.backend,
      description: this.format.text(preset.description, DESCRIPTION_MAX_LENGTH),
      deployments,
      updatedDate: this.format.date(preset.updatedDate),
    };
  }
}
