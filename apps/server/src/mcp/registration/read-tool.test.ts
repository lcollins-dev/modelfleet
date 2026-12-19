import { McpServer } from '@modelcontextprotocol/server';
import { BadRequestException, InternalServerErrorException, Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { McpFields } from './mcp-fields';
import { McpTextAnswer } from './mcp-text-answer';
import { ReadTool, TOOL_FAILED_MESSAGE } from './read-tool';
import { buildApiKey, TEST_API_KEY_ID, TEST_API_KEY_OWNER_ID } from '@/test/api-key.factory';
import { McpTestClient } from '@/test/mcp-client';

const THING = z.object({ id: z.number(), name: z.string().nullable() });

const connect = (read: () => Promise<z.input<typeof THING>>) => {
  const server = new McpServer({ name: 'test', version: '1' });

  new ReadTool(server, buildApiKey()).register(
    'read_thing',
    {
      title: 'Read a thing',
      description: 'Reads it.',
      inputSchema: { id: new McpFields().id('list_things') },
      outputSchema: THING,
    },
    read
  );

  return new McpTestClient().connect(server);
};

const connectText = (read: () => Promise<McpTextAnswer<{ lines: number }>>) => {
  const server = new McpServer({ name: 'test', version: '1' });

  new ReadTool(server, buildApiKey()).register(
    'read_text',
    {
      title: 'Read text',
      description: 'Reads it.',
      inputSchema: {},
      outputSchema: z.object({ lines: z.number(), output: z.string() }),
    },
    read
  );

  return new McpTestClient().connect(server);
};

const THING_ANSWER = { id: 4, name: 'four' };

describe('ReadTool', () => {
  beforeEach(() => {
    vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('marks the tool read-only, idempotent and closed-world', async () => {
    const { client } = await connect(() => Promise.resolve(THING_ANSWER));
    const { tools } = await client.listTools();

    expect(tools[0].annotations).toEqual({
      title: 'Read a thing',
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    });
  });

  it('lists its output schema', async () => {
    const { client } = await connect(() => Promise.resolve(THING_ANSWER));
    const { tools } = await client.listTools();

    expect(tools[0].outputSchema).toMatchObject({ type: 'object', properties: { id: { type: 'number' } } });
  });

  it('answers the result as structured content, with its JSON as text', async () => {
    const mcp = await connect(() => Promise.resolve(THING_ANSWER));

    expect(await mcp.call('read_thing', { id: 4 })).toMatchObject({ result: THING_ANSWER, json: THING_ANSWER });
  });

  it('answers only the fields its schema declares', async () => {
    const mcp = await connect(() => Promise.resolve({ ...THING_ANSWER, secret: 'kept back' }));
    const answer = await mcp.call('read_thing', { id: 4 });

    expect(answer.result).toEqual(THING_ANSWER);
    expect(answer.json).toEqual(THING_ANSWER);
  });

  it('answers a text answer as its JSON header, then its text as a block of its own, and both as structured content', async () => {
    const mcp = await connectText(() =>
      Promise.resolve(new McpTextAnswer({ lines: 2, secret: 'kept back' }, 'one\ntwo'))
    );

    const answer = await mcp.call('read_text');

    expect(answer.result).toEqual({ lines: 2, output: 'one\ntwo' });
    expect(answer.json).toEqual({ lines: 2 });
    expect(answer.text).toBe('one\ntwo');
  });

  it('answers an answer its schema refuses with the generic message, logging the issues but not the answer', async () => {
    const logged = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const { client } = await connect(vi.fn().mockResolvedValue({ id: 'sentinel-value', name: 'four' }));
    const answer = await client.callTool({ name: 'read_thing', arguments: { id: 4 } });

    expect(answer).toEqual({ content: [{ type: 'text', text: TOOL_FAILED_MESSAGE }], isError: true });
    expect(logged.mock.calls[0][0]).toMatchObject({ tool: 'read_thing', issues: [{ path: ['id'] }] });
    expect(JSON.stringify(logged.mock.calls)).not.toContain('sentinel-value');
  });

  it("logs each call with the caller's key and owner, and nothing of the key itself", async () => {
    const log = vi.spyOn(Logger.prototype, 'log');
    const mcp = await connect(() => Promise.resolve(THING_ANSWER));

    await mcp.call('read_thing', { id: 4 });

    expect(log).toHaveBeenCalledWith(
      { apiKeyId: TEST_API_KEY_ID, userId: TEST_API_KEY_OWNER_ID, tool: 'read_thing' },
      expect.any(String)
    );
    expect(JSON.stringify(log.mock.calls)).not.toContain('b'.repeat(64));
  });

  it('refuses arguments its schema refuses, before reading', async () => {
    const read = vi.fn().mockResolvedValue(null);
    const mcp = await connect(read);

    expect((await mcp.call('read_thing', { id: 0 })).error).toContain('Give an id from a list tool.');
    expect(read).not.toHaveBeenCalled();
  });

  it('refuses an argument the tool does not take, naming it, before reading', async () => {
    const read = vi.fn().mockResolvedValue(null);
    const mcp = await connect(read);

    expect((await mcp.call('read_thing', { id: 4, idd: 5 })).error).toContain('idd');
    expect(read).not.toHaveBeenCalled();
  });

  it('lists the tool as taking no other arguments', async () => {
    const { client } = await connect(() => Promise.resolve(THING_ANSWER));
    const { tools } = await client.listTools();

    expect(tools[0].inputSchema).toMatchObject({
      properties: { id: { type: 'integer' } },
      additionalProperties: false,
    });
  });

  it('answers a refusal with its message', async () => {
    const mcp = await connect(() => Promise.reject(new BadRequestException('This node does not exist')));

    expect(await mcp.client.callTool({ name: 'read_thing', arguments: { id: 4 } })).toEqual({
      content: [{ type: 'text', text: 'This node does not exist' }],
      isError: true,
    });
  });

  it.each([
    ['a server error', new InternalServerErrorException('pool exhausted')],
    ['any other failure', new Error('connection to 192.0.2.1 refused')],
  ])('answers %s with a generic message, logging the detail', async (_name, error) => {
    const logged = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const mcp = await connect(() => Promise.reject(error));

    expect(await mcp.call('read_thing', { id: 4 })).toMatchObject({ error: TOOL_FAILED_MESSAGE });
    expect(logged).toHaveBeenCalledWith({ error, tool: 'read_thing' }, expect.any(String));
  });
});
