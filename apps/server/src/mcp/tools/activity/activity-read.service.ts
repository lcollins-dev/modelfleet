import { Injectable } from '@nestjs/common';

import { DownloadState, EventDetail, EventPartyType, EventSeverity, EventType } from '@libs/dto';

import { Download } from '@/core/download/entities/download.entity';
import { Event } from '@/core/event/entities/event.entity';

import { ApiKeyService } from '@/core/api-key/api-key.service';
import { DeploymentService } from '@/core/deployment/deployment.service';
import { DownloadService } from '@/core/download/download.service';
import { EventService } from '@/core/event/event.service';
import { ModelService } from '@/core/model/model.service';
import { NodeService } from '@/core/node/node.service';
import { PresetService } from '@/core/preset/preset.service';
import { UserService } from '@/core/user/user.service';

import { McpFormat } from '../../common/mcp-format';
import { READABLE_EVENT_TYPES } from '../../common/readable-event-types';
import { IMcpPage } from '../../common/types/mcp-page';
import { McpDownload, McpEvent } from './schemas/activity';

/** `email` names a person, and `output` is a container's own output, which only an instance output read may return. */
const WITHHELD_DETAIL_KEYS = new Set(['email', 'output']);

const MESSAGE_MAX_LENGTH = 300;
const DETAIL_KEYS_MAX = 16;
const DETAIL_VALUE_MAX_LENGTH = 80;
const TARGETS_MAX = 5;
const TARGET_MESSAGE_MAX_LENGTH = 200;

export interface IEventFilter {
  type?: EventType[];
  excludeType?: EventType[];
  severity?: EventSeverity[];
  subjectType?: EventPartyType;
  subjectId?: number;
  since?: string;
  page: number;
  pageSize: number;
}

export interface IDownloadFilter {
  search?: string;
  state?: DownloadState;
  page: number;
  pageSize: number;
}

@Injectable()
export class ActivityReadService {
  constructor(
    private readonly format: McpFormat,
    private readonly eventService: EventService,
    private readonly downloadService: DownloadService,
    private readonly userService: UserService,
    private readonly nodeService: NodeService,
    private readonly modelService: ModelService,
    private readonly presetService: PresetService,
    private readonly deploymentService: DeploymentService,
    private readonly apiKeyService: ApiKeyService
  ) {}

  async eventPage(filter: IEventFilter): Promise<IMcpPage<McpEvent>> {
    const [events, total] = await this.eventService.findAndCount(
      {
        type: filter.type ?? READABLE_EVENT_TYPES,
        excludeType: filter.excludeType,
        severity: filter.severity,
        subjectType: filter.subjectType,
        subjectId: filter.subjectId === undefined ? undefined : `${filter.subjectId}`,
        fromDate: filter.since === undefined ? undefined : new Date(filter.since),
      },
      filter.pageSize * (filter.page - 1),
      filter.pageSize
    );
    const partyNames = await this.partyNames(events);

    return this.format.page(
      events.map(event => this.event(event, partyNames)),
      total,
      filter.page,
      filter.pageSize
    );
  }

  async downloadPage(filter: IDownloadFilter): Promise<IMcpPage<McpDownload>> {
    const [downloads, total] = await this.downloadService.findAndCount(
      { search: filter.search === '' ? undefined : filter.search, state: filter.state },
      filter.pageSize * (filter.page - 1),
      filter.pageSize
    );

    return this.format.page(
      downloads.map(download => this.download(download)),
      total,
      filter.page,
      filter.pageSize
    );
  }

  private event(event: Event, partyNames: Map<string, string>): McpEvent {
    return {
      id: event.id,
      type: event.type,
      severity: event.severity,
      actor: this.party(event.actorType, event.actorId, partyNames),
      subject: this.party(event.subjectType, event.subjectId, partyNames),
      message: this.format.text(event.message, MESSAGE_MAX_LENGTH),
      detail: this.detail(event.detail),
      createdDate: this.format.date(event.createdDate),
    };
  }

  /** Needs the files and targets relations loaded, with each target's node. */
  private download(download: Download): McpDownload {
    const files = download.files ?? [];
    const targets = download.targets ?? [];

    return {
      id: download.id,
      source: download.source,
      repository: download.repository,
      revision: download.revision,
      directory: download.directory,
      state: this.downloadService.stateOf(download),
      fileCount: files.length,
      totalGiB: this.format.gib(files.reduce((sum, file) => sum + file.sizeBytes, 0)),
      targets: targets.slice(0, TARGETS_MAX).map(target => ({
        nodeId: target.nodeId,
        nodeName: target.node?.name ?? null,
        state: target.state,
        modelDirectory: target.modelDirectory,
        message: this.format.text(target.message, TARGET_MESSAGE_MAX_LENGTH),
        settledDate: this.format.date(target.settledDate),
      })),
      targetsOmitted: Math.max(targets.length - TARGETS_MAX, 0),
      createdDate: this.format.date(download.createdDate),
    };
  }

  private partyKey(partyType: string | null, partyId: string | null): string {
    return `${partyType}:${partyId}`;
  }

  private party(partyType: string | null, partyId: string | null, partyNames: Map<string, string>): string | null {
    if (partyType === null) {
      return null;
    }

    const name = partyNames.get(this.partyKey(partyType, partyId));

    return name === undefined ? `${partyType} ${partyId ?? ''}`.trim() : `${partyType} ${name} (${partyId})`;
  }

  private detail(detail: EventDetail): Record<string, string | number | boolean> {
    return Object.fromEntries(
      Object.entries(detail)
        .filter(([key]) => !WITHHELD_DETAIL_KEYS.has(key))
        .slice(0, DETAIL_KEYS_MAX)
        .map(([key, value]) => [
          key,
          typeof value === 'string' ? (this.format.text(value, DETAIL_VALUE_MAX_LENGTH) ?? '') : value,
        ])
    );
  }

  /** Keyed by `partyKey`, and holding only the parties that still exist. */
  private async partyNames(events: Event[]): Promise<Map<string, string>> {
    const ids = new Map<EventPartyType, number[]>();

    for (const event of events) {
      this.collect(event.actorType, event.actorId, ids);
      this.collect(event.subjectType, event.subjectId, ids);
    }

    const idsOf = (partyType: EventPartyType) => ids.get(partyType) ?? [];
    const found: [EventPartyType, Map<number, string>][] = [
      [EventPartyType.USER, await this.userService.findNames(idsOf(EventPartyType.USER))],
      [EventPartyType.NODE, await this.nodeService.findNames(idsOf(EventPartyType.NODE))],
      [EventPartyType.MODEL, await this.modelService.findNames(idsOf(EventPartyType.MODEL))],
      [EventPartyType.PRESET, await this.presetService.findNames(idsOf(EventPartyType.PRESET))],
      [EventPartyType.DEPLOYMENT, await this.deploymentService.findNames(idsOf(EventPartyType.DEPLOYMENT))],
      [EventPartyType.API_KEY, await this.apiKeyService.findNames(idsOf(EventPartyType.API_KEY))],
      [EventPartyType.DOWNLOAD, await this.downloadService.findNames(idsOf(EventPartyType.DOWNLOAD))],
    ];

    const names = new Map<string, string>();

    for (const [partyType, byId] of found) {
      for (const [rowId, name] of byId) {
        names.set(this.partyKey(partyType, `${rowId}`), name);
      }
    }

    return names;
  }

  private collect(partyType: EventPartyType | null, partyId: string | null, ids: Map<EventPartyType, number[]>): void {
    const rowId = partyId === null ? NaN : parseInt(partyId, 10);

    if (partyType === null || isNaN(rowId)) {
      return;
    }

    ids.set(partyType, [...(ids.get(partyType) ?? []), rowId]);
  }
}
