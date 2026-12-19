import { ArgumentMetadata, Injectable } from '@nestjs/common';

import { BackendId } from '@libs/backends';
import { AuthoredDocument, CreatePresetRequestDto, UpdatePresetRequestDto } from '@libs/dto';

import { ZodPipe } from '@/common/pipes/zod.pipe';

import { ModelReadService } from '../model-read.service';
import { DeploymentService } from '@/core/deployment/deployment.service';
import { IEventActor } from '@/core/event/event.service';
import { PresetService } from '@/core/preset/preset.service';

import { RedactedEdits, SettingsEdits } from '../../../redaction/redacted-edits';
import { McpPresetUpdated, McpPresetWritten } from './schemas/preset-write';

const BODY: ArgumentMetadata = { type: 'body' };
const CHANGED_FIELDS_MAX = 50;

export interface IPresetCreate {
  name: string;
  backend: BackendId;
  description?: string | null;
  settings?: SettingsEdits;
}

export interface IPresetUpdate {
  presetId: number;
  name?: string;
  description?: string;
  settings?: SettingsEdits;
}

/**
 * Changes presets for an agent through the same core writes and request rules as the console. A field the agent leaves
 * out keeps its stored value, and settings are applied as edits to the stored YAML.
 */
@Injectable()
export class PresetWriteService {
  private readonly redactedEdits = new RedactedEdits();

  private readonly createPipe = new ZodPipe(CreatePresetRequestDto);

  private readonly updatePipe = new ZodPipe(UpdatePresetRequestDto);

  constructor(
    private readonly modelReadService: ModelReadService,
    private readonly presetService: PresetService,
    private readonly deploymentService: DeploymentService
  ) {}

  async create(create: IPresetCreate, actor: IEventActor): Promise<McpPresetWritten> {
    const edits = this.redactedEdits.toDocumentEdits(create.backend, create.settings ?? {}, {}, {});
    const request = this.createPipe.transform(
      {
        name: create.name,
        backend: create.backend,
        description: create.description ?? null,
        document: new AuthoredDocument('').withEdits(edits),
      },
      BODY
    );

    const preset = await this.presetService.create(
      {
        name: request.name,
        backend: request.backend,
        description: request.description ?? '',
        document: request.document,
      },
      actor
    );

    return { preset: await this.modelReadService.preset(preset.id) };
  }

  /** The impact is measured against the preset as stored, before the write replaces it. */
  async update(update: IPresetUpdate, actor: IEventActor): Promise<McpPresetUpdated> {
    const stored = await this.presetService.findWithThrow(update.presetId);
    const edits = this.redactedEdits.toDocumentEdits(stored.backend, update.settings ?? {}, stored.configuration, {});
    const request = this.updatePipe.transform(
      {
        name: update.name ?? stored.name,
        description: update.description ?? stored.description ?? '',
        document: new AuthoredDocument(stored.document).withEdits(edits),
      },
      BODY
    );

    const impact = await this.deploymentService.findPresetImpact(stored.id, request.document);

    await this.presetService.update(stored.id, request, actor);

    return {
      preset: await this.modelReadService.preset(stored.id),
      impact: {
        ...impact,
        changedFields: impact.changedFields.slice(0, CHANGED_FIELDS_MAX),
        changedFieldsOmitted: Math.max(impact.changedFields.length - CHANGED_FIELDS_MAX, 0),
      },
    };
  }
}
