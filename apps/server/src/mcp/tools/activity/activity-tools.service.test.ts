import { Logger } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { DownloadState, DownloadTargetState, EventPartyType, EventSeverity, EventType } from '@libs/dto';

import { Download } from '@/core/download/entities/download.entity';
import { Event } from '@/core/event/entities/event.entity';

import { ActivityReadService } from './activity-read.service';
import { ActivityToolsService } from './activity-tools.service';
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
import { buildApiKey } from '@/test/api-key.factory';
import { buildDownload, buildDownloadTarget } from '@/test/download.factory';
import { ANSWER_MAX_LENGTH, McpTestClient } from '@/test/mcp-client';
import { TEST_NODE_ID } from '@/test/node.factory';

const LONG = 'x'.repeat(5_000);

const buildEvent = (overrides: Partial<Event> = {}): Event => {
  const event = new Event({
    type: EventType.INSTANCE_STOPPED,
    severity: EventSeverity.WARNING,
    actorType: null,
    actorId: null,
    subjectType: EventPartyType.NODE,
    subjectId: `${TEST_NODE_ID}`,
    message: 'Stopped **llama-chat** on **rig-01**',
    detail: { name: 'llama-chat', output: 'HF_TOKEN=hf_sentinel_secret_value', email: 'ada@example.com' },
  });

  event.id = 1;
  event.createdDate = new Date('2026-08-20T12:00:00Z');

  Object.assign(event, overrides);

  return event;
};

describe('ActivityToolsService', () => {
  let events: Event[];
  let downloads: Download[];
  let findEvents: ReturnType<typeof vi.fn>;
  let mcp: McpTestClient;

  beforeEach(async () => {
    vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);

    events = [buildEvent()];
    downloads = [buildDownload([buildDownloadTarget(TEST_NODE_ID, DownloadTargetState.FAILED)])];
    findEvents = vi.fn((_criteria, skip: number, take: number) =>
      Promise.resolve([events.slice(skip, skip + take), events.length])
    );

    const names = vi.fn().mockResolvedValue(new Map());
    const downloadService = {
      findAndCount: vi.fn((_criteria, skip: number, take: number) =>
        Promise.resolve([downloads.slice(skip, skip + take), downloads.length])
      ),
      stateOf: vi.fn().mockReturnValue(DownloadState.FAILED),
      findNames: names,
    };

    const service = new ActivityToolsService(
      new ActivityReadService(
        new McpFormat(),
        { findAndCount: findEvents } as unknown as EventService,
        downloadService as unknown as DownloadService,
        { findNames: names } as unknown as UserService,
        { findNames: vi.fn().mockResolvedValue(new Map([[TEST_NODE_ID, 'rig-01']])) } as unknown as NodeService,
        { findNames: names } as unknown as ModelService,
        { findNames: names } as unknown as PresetService,
        { findNames: names } as unknown as DeploymentService,
        { findNames: names } as unknown as ApiKeyService
      )
    );

    mcp = await new McpTestClient().connectProviders([service], buildApiKey());
  });

  it('names each party, and withholds container output and email addresses from the detail', async () => {
    const answer = await mcp.call('list_events');

    expect(answer.result).toMatchObject({
      rows: [{ subject: `node rig-01 (${TEST_NODE_ID})`, detail: { name: 'llama-chat' } }],
    });
    expect(JSON.stringify(answer.result)).not.toContain('sentinel');
    expect(JSON.stringify(answer.result)).not.toContain('ada@example.com');
  });

  it('never reads sign-in events, whose messages name an email address', async () => {
    await mcp.call('list_events');

    expect(findEvents).toHaveBeenCalledWith(expect.objectContaining({ type: READABLE_EVENT_TYPES }), 0, 20);
    expect(READABLE_EVENT_TYPES).not.toContain(EventType.USER_SIGNED_IN);
    expect((await mcp.call('list_events', { type: [EventType.USER_SIGN_IN_FAILED] })).error).toContain(
      'Give event types from'
    );
    expect((await mcp.call('list_events', { excludeType: [EventType.USER_SIGNED_IN] })).error).toContain(
      'Give event types from'
    );
    expect((await mcp.call('list_events', { excludeType: [] })).error).toBeDefined();
  });

  it('passes the filters through', async () => {
    await mcp.call('list_events', {
      excludeType: [EventType.INSTANCE_OUTPUT_READ],
      severity: [EventSeverity.ERROR],
      subjectType: EventPartyType.DEPLOYMENT,
      subjectId: 3,
      since: '2026-08-20T00:00:00Z',
      page: 2,
      pageSize: 10,
    });

    expect(findEvents).toHaveBeenCalledWith(
      expect.objectContaining({
        type: READABLE_EVENT_TYPES,
        excludeType: [EventType.INSTANCE_OUTPUT_READ],
        severity: [EventSeverity.ERROR],
        subjectType: EventPartyType.DEPLOYMENT,
        subjectId: '3',
        fromDate: new Date('2026-08-20T00:00:00Z'),
      }),
      10,
      10
    );
  });

  it('reads downloads with each target node, and no file listing', async () => {
    const { result } = await mcp.call('list_downloads');

    expect(result).toMatchObject({
      rows: [
        { repository: 'owner/repo', state: DownloadState.FAILED, fileCount: 0, targets: [{ nodeName: 'gpu-042' }] },
      ],
    });
  });

  it('keeps full pages within what an agent can read', async () => {
    const detail = Object.fromEntries(Array.from({ length: 64 }, (_unused, index) => [`key${index}`, LONG]));

    events = Array.from({ length: 100 }, (_unused, index) => buildEvent({ id: index, message: LONG, detail }));
    downloads = Array.from({ length: 100 }, () => {
      const download = buildDownload(
        Array.from({ length: 100 }, (_unused, nodeId) => {
          const target = buildDownloadTarget(nodeId, DownloadTargetState.FAILED);

          target.message = LONG;

          return target;
        })
      );

      download.repository = 'r'.repeat(256);
      download.directory = 'd'.repeat(512);

      return download;
    });

    for (const [name, pageSize] of [
      ['list_events', 25],
      ['list_downloads', 20],
    ] as const) {
      const answer = await mcp.call(name, { pageSize });

      expect(answer.error).toBeUndefined();
      expect(answer.length, name).toBeLessThan(ANSWER_MAX_LENGTH);
    }
  });
});
