import { ConflictException, Logger, NotFoundException } from '@nestjs/common';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { InstanceState } from '@libs/agent-protocol';
import { BackendId, ENVIRONMENT_FIELD } from '@libs/backends';
import { ConfigurationSource, EventPartyType } from '@libs/dto';

import { Instance } from '@/core/instance/entities/instance.entity';

import { InstanceOutputReadService } from './instance-output-read.service';
import { InstanceToolsService } from './instance-tools.service';
import { InstanceOutputService } from '@/core/instance-output/instance-output.service';

import { REDACTED } from '../../redaction/configuration-redactor';
import { buildApiKey, TEST_API_KEY_ID } from '@/test/api-key.factory';
import { buildDeployment } from '@/test/deployment.factory';
import { buildInstance, TEST_INSTANCE_KEY } from '@/test/instance.factory';
import { ANSWER_MAX_LENGTH, McpTestClient } from '@/test/mcp-client';
import { McpReadMocks } from '@/test/mcp-read-mocks';
import { buildNode } from '@/test/node.factory';

const SENTINEL = 'sentinel-secret-value';
const LONG = 'x'.repeat(5_000);

const stampAt = (second: number, fraction = '000000000') =>
  `2026-10-15T14:${String(Math.floor(second / 60)).padStart(2, '0')}:${String(second % 60).padStart(2, '0')}.${fraction}Z`;

const lineAt = (second: number, text: string) => `${stampAt(second)} ${text}\n`;

describe('InstanceToolsService', () => {
  let mocks: McpReadMocks;
  let instance: Instance;
  let written: string;
  let tailComplete: boolean;
  let instanceOutputService: { open: ReturnType<typeof vi.fn>; recordRead: ReturnType<typeof vi.fn> };
  let mcp: McpTestClient;

  const output = (text: string) => {
    written = text;
  };

  const bodyOf = (text: string) => {
    const body = new PassThrough();

    body.end(text);

    return body;
  };

  const openOnce = (stream: PassThrough) => {
    instanceOutputService.open.mockResolvedValueOnce({
      response: { status: 200, tailComplete: true, stream },
      deployment: instance.deployment,
      node: instance.node,
    });
  };

  const read = async (args: Record<string, unknown> = {}) =>
    mcp.call('read_instance_output', { instanceKey: TEST_INSTANCE_KEY, ...args });

  beforeEach(async () => {
    vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);

    mocks = new McpReadMocks();
    instance = buildInstance({
      instanceState: InstanceState.READY,
      deployment: buildDeployment(),
      node: buildNode(),
    });
    written = '';
    tailComplete = true;

    mocks.deploymentService.resolveConfiguration.mockReturnValue({
      backend: BackendId.LLAMA_CPP,
      configuration: {},
      entries: [
        {
          key: ENVIRONMENT_FIELD,
          value: { HF_TOKEN: SENTINEL },
          source: ConfigurationSource.DEPLOYMENT,
          modelled: true,
        },
      ],
    });
    mocks.instanceService.findByKey.mockImplementation(() => Promise.resolve(instance));
    mocks.instanceService.findAll.mockImplementation(() => Promise.resolve([instance]));

    instanceOutputService = {
      open: vi.fn(() =>
        Promise.resolve({
          response: { status: 200, tailComplete, stream: bodyOf(written) },
          deployment: instance.deployment,
          node: instance.node,
        })
      ),
      recordRead: vi.fn().mockResolvedValue(undefined),
    };

    const moduleRef = await mocks.compile([
      InstanceOutputReadService,
      InstanceToolsService,
      { provide: InstanceOutputService, useValue: instanceOutputService },
    ]);

    mcp = await new McpTestClient().connectProviders([moduleRef.get(InstanceToolsService)], buildApiKey());
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('registration', () => {
    it('marks every instance tool read-only, and takes no argument it does not name', async () => {
      const { tools } = await mcp.client.listTools();

      expect(tools.map(tool => tool.name).sort()).toEqual(['get_instance', 'list_instances', 'read_instance_output']);

      for (const tool of tools) {
        expect(tool.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false });
        expect(tool.inputSchema).toMatchObject({ additionalProperties: false });
      }

      expect((await read({ tail: 5 })).error).toContain('tail');
    });

    it('tells the agent that each live output read is logged and every call limited', async () => {
      const { tools } = await mcp.client.listTools();

      expect(tools.find(tool => tool.name === 'read_instance_output')?.description).toContain(
        'Each live output read is logged under your key, and every call counts toward a rate limit.'
      );
    });

    it.each([
      [{ instanceKey: 'not-a-key' }, 'Give an instanceKey'],
      [{ limit: 2_001 }, 'Ask for 1 to 2000 lines.'],
      [{ waitSeconds: 21, after: stampAt(0) }, 'Wait 0 to 20 seconds.'],
      [{ context: 2 }, 'Give context only with contains.'],
      [{ waitSeconds: 5 }, 'Give waitSeconds only with after.'],
      [{ after: 'yesterday' }, 'Use a previous nextCursor or an ISO 8601 date.'],
    ])('refuses %j before reading', async (args, message) => {
      expect((await read(args)).error).toContain(message);
      expect(instanceOutputService.open).not.toHaveBeenCalled();
    });
  });

  describe('list_instances and get_instance', () => {
    it('pages the instances and reads one in full', async () => {
      const list = await mcp.call('list_instances', { state: [InstanceState.READY] });
      const one = await mcp.call('get_instance', { instanceKey: TEST_INSTANCE_KEY });

      expect(list.result).toMatchObject({ total: 1, rows: [{ instanceKey: TEST_INSTANCE_KEY, state: 'ready' }] });
      expect(one.result).toMatchObject({ instanceKey: TEST_INSTANCE_KEY, deploymentName: 'llama-chat' });
    });

    it('keeps a full page and the largest instance within what an agent can read', async () => {
      const instances = Array.from({ length: 200 }, (_unused, index) =>
        buildInstance({
          instanceKey: `${index}`,
          message: 'm'.repeat(512),
          pins: { cpu: false, gpus: Array.from({ length: 16 }, (_unused2, gpu) => `GPU-${gpu}-${'k'.repeat(60)}`) },
          deployment: buildDeployment({ name: 'd'.repeat(128) }),
          node: buildNode({ name: 'n'.repeat(128) }),
        })
      );

      mocks.instanceService.findAll.mockResolvedValue(instances);
      instance = instances[0];

      const list = await mcp.call('list_instances', { pageSize: 50 });
      const one = await mcp.call('get_instance', { instanceKey: TEST_INSTANCE_KEY });

      expect(list.error).toBeUndefined();
      expect(list.length).toBeLessThan(50 * 1_500);
      expect(one.error).toBeUndefined();
      expect(one.length).toBeLessThan(ANSWER_MAX_LENGTH);
    });
  });

  describe('read_instance_output', () => {
    it('answers the newest lines, oldest first, under a header, and records the read under the key', async () => {
      output(lineAt(1, 'loading') + lineAt(2, 'ready'));

      const answer = await read({ limit: 2 });

      expect(instanceOutputService.open).toHaveBeenCalledWith(instance, 2, expect.any(AbortSignal));
      expect(instanceOutputService.recordRead).toHaveBeenCalledWith(instance, {
        actorType: EventPartyType.API_KEY,
        actorId: `${TEST_API_KEY_ID}`,
      });
      const header = {
        instanceKey: TEST_INSTANCE_KEY,
        deploymentId: 3,
        deploymentName: 'llama-chat',
        nodeName: 'rig-01',
        state: 'ready',
        lines: 2,
        reachesStart: true,
        more: false,
        missedLines: false,
        cutLines: false,
        nextCursor: `${stampAt(2)}#1`,
        note: null,
      };
      const text = '2026-10-15T14:00:01.000Z  loading\n2026-10-15T14:00:02.000Z  ready';

      expect(answer.json).toEqual(header);
      expect(answer.text).toBe(text);
      expect(answer.result).toEqual({ ...header, output: text });
    });

    it('says when older lines exist beyond those shown', async () => {
      tailComplete = false;
      output(lineAt(1, 'one') + lineAt(2, 'two'));

      const { result } = await read({ limit: 2 });

      expect(result).toMatchObject({ reachesStart: false });
      expect(JSON.stringify(result)).toContain('Raise limit for older lines.');
    });

    it('says older matches exist only where the limit cut some off, as a search reads its whole reach', async () => {
      tailComplete = false;
      output(lineAt(1, 'error one') + lineAt(2, 'fine') + lineAt(3, 'error two'));

      const all = await read({ contains: 'error' });
      const cut = await read({ contains: 'error', limit: 1 });

      expect(all.result).toMatchObject({ lines: 2, reachesStart: false, note: null });
      expect(cut.text).toBe('2026-10-15T14:00:03.000Z : error two');
      expect(cut.result).toMatchObject({ note: 'Raise limit for older lines.' });
    });

    it('answers only the lines after a cursor, counting lines that share its stamp', async () => {
      output(lineAt(1, 'old') + lineAt(2, 'same a') + lineAt(2, 'same b') + lineAt(3, 'new'));

      const answer = await read({ after: `${stampAt(2)}#1` });

      expect(instanceOutputService.open).toHaveBeenCalledWith(instance, 5_000, expect.any(AbortSignal));
      expect(answer.text).toBe('2026-10-15T14:00:02.000Z  same b\n2026-10-15T14:00:03.000Z  new');
      expect(answer.result).toMatchObject({ lines: 2, nextCursor: `${stampAt(3)}#1`, more: false });
    });

    it('takes an ISO date as after, and keeps the oldest lines first, saying more follow', async () => {
      output(lineAt(1, 'old') + lineAt(2, 'a') + lineAt(3, 'b') + lineAt(4, 'c'));

      const answer = await read({ after: '2026-10-15T14:00:01.5Z', limit: 2 });

      expect(answer.text).toBe('2026-10-15T14:00:02.000Z  a\n2026-10-15T14:00:03.000Z  b');
      expect(answer.result).toMatchObject({ more: true, nextCursor: `${stampAt(3)}#1` });
    });

    it('says lines were missed where the cursor is older than the oldest line it could read', async () => {
      tailComplete = false;
      output(lineAt(10, 'later'));

      expect((await read({ after: stampAt(1) })).result).toMatchObject({ missedLines: true });
    });

    it('searches case-insensitively, marking matches and context in groups, as grep does', async () => {
      output(
        lineAt(1, 'a') +
          lineAt(2, 'ERROR one') +
          lineAt(3, 'b') +
          lineAt(4, 'c') +
          lineAt(5, 'd') +
          lineAt(6, 'error two')
      );

      const answer = await read({ contains: 'error', context: 1 });

      expect(answer.text).toBe(
        [
          '2026-10-15T14:00:01.000Z - a',
          '2026-10-15T14:00:02.000Z : ERROR one',
          '2026-10-15T14:00:03.000Z - b',
          '--',
          '2026-10-15T14:00:05.000Z - d',
          '2026-10-15T14:00:06.000Z : error two',
        ].join('\n')
      );
      expect(answer.result).toMatchObject({ lines: 5 });
    });

    it('scrubs every line before searching it, so a secret can be neither read nor found', async () => {
      output(lineAt(1, `export HF_TOKEN=${SENTINEL}`) + lineAt(2, `using ${SENTINEL}`));

      const all = await read();
      const found = await read({ contains: SENTINEL.slice(0, 12) });
      const control = await read({ contains: 'using' });

      expect(all.text).toBe(
        `2026-10-15T14:00:01.000Z  export HF_TOKEN=${REDACTED}\n2026-10-15T14:00:02.000Z  using ${REDACTED}`
      );
      expect(found.result).toMatchObject({ lines: 0, note: null });
      expect(control.text).toBe(`2026-10-15T14:00:02.000Z : using ${REDACTED}`);
    });

    it('answers a failed instance whose container is gone with the output the node saved, recording no read', async () => {
      instance = buildInstance({
        instanceState: InstanceState.FAILED,
        message: `CUDA out of memory\nkey ${SENTINEL}`,
        deployment: buildDeployment(),
        node: buildNode(),
      });
      instanceOutputService.open.mockRejectedValue(new NotFoundException('The container was not found'));

      const answer = await read();

      expect(answer.text).toBe(`CUDA out of memory\nkey ${REDACTED}`);
      expect(answer.result).toMatchObject({ lines: 2, nextCursor: null });
      expect(JSON.stringify(answer.result)).toContain('the output the node saved from the failed launch');
      expect(instanceOutputService.recordRead).not.toHaveBeenCalled();
    });

    it("answers a node's refusal as a tool error", async () => {
      instanceOutputService.open.mockRejectedValue(
        new ConflictException('Cannot load output because the node is disconnected')
      );

      expect(await read()).toMatchObject({ error: 'Cannot load output because the node is disconnected' });
    });

    it('records every read after a cursor, as a poll is a read too', async () => {
      output(lineAt(1, 'one'));

      await read({ after: stampAt(0) });
      await read({ after: `${stampAt(1)}#1` });

      expect(instanceOutputService.recordRead).toHaveBeenCalledTimes(2);
    });

    it('answers a caught-up poll over a long tail with nothing more to follow', async () => {
      tailComplete = false;
      output(
        Array.from({ length: 5_000 }, (_unused, index) => `${stampAt(1, String(index).padStart(9, '0'))} line\n`).join(
          ''
        )
      );

      const answer = await read({ after: `${stampAt(1, String(4_999).padStart(9, '0'))}#1` });

      expect(answer.result).toMatchObject({ lines: 0, more: false, note: null });
    });

    it('never moves the cursor back past after, as from a clock ahead of the node', async () => {
      output(lineAt(1, 'one') + lineAt(2, 'two'));

      expect((await read({ after: stampAt(30) })).result).toMatchObject({ lines: 0, nextCursor: `${stampAt(30)}#0` });
    });

    it('merges context that overlaps into one group', async () => {
      output(lineAt(1, 'a') + lineAt(2, 'error one') + lineAt(3, 'b') + lineAt(4, 'error two') + lineAt(5, 'c'));

      const answer = await read({ contains: 'error', context: 1 });

      expect(answer.text).not.toContain('--');
      expect(answer.result).toMatchObject({ lines: 5 });
    });

    it('waits for limit lines newer than the cursor, then answers them', async () => {
      const stream = new PassThrough();

      stream.write(lineAt(1, 'old'));
      setTimeout(() => stream.write(lineAt(2, 'first')), 400);
      setTimeout(() => stream.write(lineAt(3, 'second')), 800);
      openOnce(stream);

      const started = Date.now();
      const answer = await read({ after: `${stampAt(1)}#1`, waitSeconds: 5, limit: 2 });

      expect(Date.now() - started).toBeLessThan(2_000);
      expect(answer.text).toBe('2026-10-15T14:00:02.000Z  first\n2026-10-15T14:00:03.000Z  second');
      expect(answer.result).toMatchObject({ more: false, nextCursor: `${stampAt(3)}#1` });
    });

    it('reads past non-matching new lines for a match while following a full tail', async () => {
      const stream = new PassThrough();
      const tail = Array.from({ length: 5_000 }, () => lineAt(1, 'old')).join('');

      stream.write(tail);
      setTimeout(() => stream.write(lineAt(2, 'loading') + lineAt(3, 'loading')), 100);
      setTimeout(() => stream.write(lineAt(4, 'ready')), 300);
      openOnce(stream);

      const answer = await read({ after: `${stampAt(1)}#5000`, waitSeconds: 5, limit: 1, contains: 'ready' });

      expect(answer.text).toBe('2026-10-15T14:00:04.000Z : ready');
    });

    it('aborts the relay request once the read is done', async () => {
      output(lineAt(1, 'one'));

      await read();

      expect(instanceOutputService.open).toHaveBeenCalledWith(
        expect.anything(),
        expect.any(Number),
        expect.objectContaining({ aborted: true })
      );
    });

    it('waits for the context after the last match before answering', async () => {
      const stream = new PassThrough();

      stream.write(lineAt(1, 'old'));
      setTimeout(() => stream.write(lineAt(2, 'ready')), 200);
      setTimeout(() => stream.write(lineAt(3, 'serving')), 400);
      openOnce(stream);

      const answer = await read({ after: `${stampAt(1)}#1`, waitSeconds: 5, limit: 1, contains: 'ready', context: 1 });

      expect(answer.text).toBe('2026-10-15T14:00:02.000Z : ready\n2026-10-15T14:00:03.000Z - serving');
    });

    it('waits on a secret straddling a split while following, so a search cannot find part of it', async () => {
      const stream = new PassThrough();
      const colours = '\u001b[0m'.repeat(17_000);

      stream.write(lineAt(1, 'old'));
      setTimeout(() => stream.write(`${stampAt(2)} ${colours}${SENTINEL.slice(0, 10)}`), 100);
      setTimeout(() => stream.write(`${SENTINEL.slice(10)}\n`), 200);
      openOnce(stream);

      const started = Date.now();
      const answer = await read({
        after: `${stampAt(1)}#1`,
        waitSeconds: 1,
        limit: 1,
        contains: SENTINEL.slice(0, 10),
      });

      expect(Date.now() - started).toBeGreaterThanOrEqual(900);
      expect(answer.result).toMatchObject({ lines: 0 });
    });

    it('counts only matches toward limit while waiting with contains', async () => {
      const stream = new PassThrough();

      stream.write(lineAt(1, 'old'));
      setTimeout(() => stream.write(lineAt(2, 'loading')), 200);
      setTimeout(() => stream.write(lineAt(3, 'ready')), 400);
      openOnce(stream);

      const answer = await read({ after: `${stampAt(1)}#1`, waitSeconds: 5, limit: 1, contains: 'ready' });

      expect(answer.text).toBe('2026-10-15T14:00:03.000Z : ready');
    });

    it('scrubs a line Docker split for length whole, so no secret shows in halves', async () => {
      const stream = new PassThrough();

      stream.write(`${stampAt(1)} ${'a'.repeat(65_536)}${SENTINEL.slice(0, 10)}`);
      stream.end(`${SENTINEL.slice(10)}\n`);
      openOnce(stream);

      const answer = await read();

      expect(answer.result).toMatchObject({ lines: 1 });
      expect(answer.text).not.toContain(SENTINEL.slice(10));
    });

    it('scrubs before cutting a line, so a secret straddling the cut is never partly shown', async () => {
      output(lineAt(1, `${'a'.repeat(1_990)} ${SENTINEL}`));

      const answer = await read();

      expect(answer.text).not.toContain(SENTINEL.slice(0, 5));
    });

    it('keeps the worst case within what an agent can read, cutting long lines', async () => {
      tailComplete = false;
      output(Array.from({ length: 2_000 }, (_unused, index) => lineAt(index, LONG)).join(''));

      const answer = await read({ limit: 2_000 });

      expect(answer.error).toBeUndefined();
      expect(answer.length).toBeLessThan(ANSWER_MAX_LENGTH);
      expect(answer.result).toMatchObject({ cutLines: true });
      expect(answer.text?.split('\n')[0]).toMatch(/\.\.\.$/);
    });

    it('keeps lines that JSON escapes within reach in the structured answer too, carrying the same text', async () => {
      tailComplete = false;
      output(Array.from({ length: 2_000 }, (_unused, index) => lineAt(index, '"\\'.repeat(1_000))).join(''));

      const answer = await read({ limit: 2_000 });

      expect(answer.error).toBeUndefined();
      expect(answer.length).toBeLessThan(ANSWER_MAX_LENGTH);
      expect(answer.result).toMatchObject({ cutLines: true, output: answer.text });
    });
  });
});
