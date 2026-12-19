import { McpServer } from '@modelcontextprotocol/server';
import { BadRequestException, Logger } from '@nestjs/common';
import { ThrottlerException } from '@nestjs/throttler';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { EventPartyType } from '@libs/dto';

import { WriteThrottleService } from '../throttle/write-throttle.service';

import { McpFields } from './mcp-fields';
import { WRITE_FAILED_MESSAGE, WriteTool } from './write-tool';
import { fieldRefusal } from '@/common/validation-errors';
import { buildApiKey, TEST_API_KEY_ID } from '@/test/api-key.factory';
import { McpTestClient } from '@/test/mcp-client';

const CHANGED = z.object({ id: z.number() });

describe('WriteTool', () => {
  let count: ReturnType<typeof vi.fn<WriteThrottleService['count']>>;

  const connect = (write: () => Promise<z.input<typeof CHANGED>>) => {
    const server = new McpServer({ name: 'test', version: '1' });
    const fields = new McpFields();

    new WriteTool(server, buildApiKey(), { count } as unknown as WriteThrottleService).register(
      'change_thing',
      {
        title: 'Change a thing',
        description: 'Changes it.',
        inputSchema: {
          id: fields.id('list_things'),
          name: z.string().optional(),
          settings: fields.settings('get_thing'),
        },
        outputSchema: CHANGED,
        destructive: true,
        idempotent: false,
      },
      write
    );

    return new McpTestClient().connect(server);
  };

  beforeEach(() => {
    vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    count = vi.fn<WriteThrottleService['count']>().mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('marks the tool as a change, with the hints its definition gives', async () => {
    const { client } = await connect(() => Promise.resolve({ id: 4 }));
    const { tools } = await client.listTools();

    expect(tools[0].annotations).toEqual({
      title: 'Change a thing',
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
    });
  });

  it("counts the caller's write budget before acting, and acts as the caller's key", async () => {
    const write = vi.fn(() => {
      expect(count).toHaveBeenCalledWith(expect.objectContaining({ id: TEST_API_KEY_ID }));

      return Promise.resolve({ id: 4 });
    });
    const mcp = await connect(write);

    expect(await mcp.call('change_thing', { id: 4 })).toMatchObject({ result: { id: 4 } });
    expect(write).toHaveBeenCalledWith(expect.objectContaining({ id: 4 }), {
      actorType: EventPartyType.API_KEY,
      actorId: `${TEST_API_KEY_ID}`,
    });
  });

  it('answers a spent write budget with its wait, and never acts', async () => {
    count.mockRejectedValue(new ThrottlerException('Too many requests. Retry in 60 seconds.'));
    const write = vi.fn();
    const mcp = await connect(write);

    expect((await mcp.call('change_thing', { id: 4 })).error).toBe('Too many requests. Retry in 60 seconds.');
    expect(write).not.toHaveBeenCalled();
  });

  it('answers a field refusal with a line per field, naming a setting under settings', async () => {
    const mcp = await connect(() =>
      Promise.reject(
        fieldRefusal([
          { path: 'name', name: 'Name', message: 'A deployment with this name already exists' },
          { path: 'placement', name: 'Placement', message: "Choose a node's CPU or one or more of its GPUs." },
          { path: 'document', name: 'Document', message: 'Enter no more than 64000 characters.' },
        ])
      )
    );

    expect((await mcp.call('change_thing', { id: 4 })).error).toBe(
      [
        'Refused:',
        'name: A deployment with this name already exists',
        "settings.placement: Choose a node's CPU or one or more of its GPUs.",
        'settings: Enter no more than 64000 characters.',
      ].join('\n')
    );
  });

  it('answers any other refusal with its message', async () => {
    const mcp = await connect(() => Promise.reject(new BadRequestException('This deployment does not exist')));

    expect((await mcp.call('change_thing', { id: 4 })).error).toBe('This deployment does not exist');
  });

  it('answers a failure with a message saying to check whether the change landed, logging the detail', async () => {
    const error = new Error('connection to 192.0.2.1 refused');
    const logged = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const mcp = await connect(() => Promise.reject(error));

    expect((await mcp.call('change_thing', { id: 4 })).error).toBe(WRITE_FAILED_MESSAGE);
    expect(logged).toHaveBeenCalledWith({ error, tool: 'change_thing' }, expect.any(String));
  });
});
