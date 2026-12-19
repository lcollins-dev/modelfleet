import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ICollectedOutput, ICollectLimits, OutputCollector } from './output-collector';

const STAMP = '2026-10-15T14:02:11.000000000Z';
const NEWER = '2026-10-15T14:02:12.000000000Z';

const settle = () => vi.advanceTimersByTimeAsync(0);

describe('OutputCollector', () => {
  let body: PassThrough;

  const limits = (overrides: Partial<ICollectLimits> = {}): ICollectLimits => ({
    lines: 100,
    deadlineMs: 5_000,
    quietFromStart: false,
    follow: null,
    keepNewest: false,
    ...overrides,
  });

  beforeEach(() => {
    vi.useFakeTimers();
    body = new PassThrough();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('stops at the line limit, marking the read full, and destroys the body', async () => {
    const read = new OutputCollector(limits({ lines: 2 })).collect(body);

    body.write('one\ntwo\nthree\n');

    expect(await read).toMatchObject({ lines: [{ text: 'one' }, { text: 'two' }], full: true, ended: false });
    expect(body.destroyed).toBe(true);
  });

  it('stops at the end of the stream, keeping a partial last line', async () => {
    const read = new OutputCollector(limits()).collect(body);

    body.end('one\nlast');

    expect(await read).toMatchObject({ lines: [{ text: 'one' }, { text: 'last' }], ended: true, full: false });
  });

  it('stops after a quiet pause that follows some output', async () => {
    const collected = vi.fn();

    void new OutputCollector(limits()).collect(body).then(collected);

    body.write('one\n');
    await vi.advanceTimersByTimeAsync(299);

    expect(collected).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);

    expect(collected).toHaveBeenCalledWith(
      expect.objectContaining({ lines: [expect.objectContaining({ text: 'one' })] })
    );
  });

  it('waits for the deadline when nothing arrives, unless the tail is known to reach the start', async () => {
    const waiting = vi.fn();
    const quiet = vi.fn();

    void new OutputCollector(limits()).collect(body).then(waiting);
    void new OutputCollector(limits({ quietFromStart: true })).collect(new PassThrough()).then(quiet);

    await vi.advanceTimersByTimeAsync(300);

    expect(quiet).toHaveBeenCalledWith({ lines: [], ended: false, full: false, droppedOldest: false });
    expect(waiting).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(4_700);

    expect(waiting).toHaveBeenCalledWith({ lines: [], ended: false, full: false, droppedOldest: false });
  });

  describe('following', () => {
    const wanted = (line: { stamp: string | null }) => (line.stamp ?? '') > STAMP;

    it('reads on past quiet pauses until the deadline, gathering every wanted line', async () => {
      const collected = vi.fn();

      void new OutputCollector(
        limits({ deadlineMs: 10_000, quietFromStart: true, follow: { wanted, lines: 10, trailing: 0 } })
      )
        .collect(body)
        .then(collected);

      body.write(`${STAMP} old\n`);
      await vi.advanceTimersByTimeAsync(2_000);
      body.write(`${NEWER} first\n`);
      await vi.advanceTimersByTimeAsync(2_000);
      body.write(`${NEWER} second\n`);
      await vi.advanceTimersByTimeAsync(5_999);

      expect(collected).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(1);

      expect(collected).toHaveBeenCalledWith(
        expect.objectContaining({
          lines: [
            expect.objectContaining({ text: 'old' }),
            expect.objectContaining({ text: 'first' }),
            expect.objectContaining({ text: 'second' }),
          ],
          full: false,
        })
      );
    });

    it('stops once enough wanted lines arrive, counting no unwanted line, without marking the read full', async () => {
      const read = new OutputCollector(
        limits({ deadlineMs: 10_000, follow: { wanted, lines: 2, trailing: 0 } })
      ).collect(body);

      body.write(`${STAMP} old\n${STAMP} older\n${NEWER} first\n`);
      await settle();
      body.write(`${NEWER} second\n`);

      expect(await read).toMatchObject({ lines: [{}, {}, {}, { text: 'second' }], full: false, ended: false });
    });

    it('reads on for the trailing lines past the last wanted one', async () => {
      const collected = vi.fn<(output: ICollectedOutput) => void>();
      const ready = (line: { text: string }) => line.text === 'ready';

      void new OutputCollector(limits({ deadlineMs: 10_000, follow: { wanted: ready, lines: 1, trailing: 2 } }))
        .collect(body)
        .then(collected);

      body.write(`${NEWER} ready\n${NEWER} after one\n`);
      await settle();

      expect(collected).not.toHaveBeenCalled();

      body.write(`${NEWER} after two\n`);
      await settle();

      expect(collected).toHaveBeenCalledWith(expect.objectContaining({ full: false }));
      expect(collected.mock.calls[0][0].lines.map(line => line.text)).toEqual(['ready', 'after one', 'after two']);
    });

    it('judges a line split for length only once whole', async () => {
      const judged = vi.fn((line: { text: string }) => line.text.endsWith('end'));
      const collected = vi.fn();

      void new OutputCollector(limits({ deadlineMs: 10_000, follow: { wanted: judged, lines: 1, trailing: 0 } }))
        .collect(body)
        .then(collected);

      body.write(`${NEWER} ${'a'.repeat(70 * 1024)}`);
      await settle();

      expect(judged).not.toHaveBeenCalled();

      body.write('end\n');
      await settle();

      expect(judged).toHaveBeenCalledTimes(1);
      expect(judged.mock.calls[0][0].text).toHaveLength(70 * 1024 + 3);
      expect(collected).toHaveBeenCalled();
    });

    it('stops at once when the stream ends', async () => {
      const read = new OutputCollector(
        limits({ deadlineMs: 10_000, follow: { wanted, lines: 5, trailing: 0 } })
      ).collect(body);

      body.end(`${NEWER} last\n`);

      expect(await read).toMatchObject({ lines: [{ text: 'last' }], ended: true, full: false });
    });

    it('stops past 4 Mi characters, marking the read full', async () => {
      const read = new OutputCollector(
        limits({ lines: 10_000, deadlineMs: 10_000, follow: { wanted, lines: 10_000, trailing: 0 } })
      ).collect(body);

      body.write(`${NEWER} ${'x'.repeat(1_023)}\n`.repeat(5 * 1024));

      expect(await read).toMatchObject({ full: true, droppedOldest: false });
    });

    it('stops at the deadline while no wanted line comes', async () => {
      const collected = vi.fn();

      void new OutputCollector(limits({ deadlineMs: 2_000, follow: { wanted: () => false, lines: 1, trailing: 0 } }))
        .collect(body)
        .then(collected);

      body.write('one\n');
      await vi.advanceTimersByTimeAsync(2_000);

      expect(collected).toHaveBeenCalledWith(expect.objectContaining({ ended: false, full: false }));
    });
  });

  describe('past 4 Mi characters', () => {
    const line = `${'x'.repeat(1_023)}\n`;
    const flood = line.repeat(5 * 1024);

    it('stops, keeping the oldest lines, when reading on from a cursor', async () => {
      const read = new OutputCollector(limits({ lines: 10_000 })).collect(body);

      body.write(flood);

      expect(await read).toMatchObject({ full: true, droppedOldest: false });
    });

    it('drops the oldest lines and reads on for a tail, so the newest are kept', async () => {
      const read = new OutputCollector(limits({ lines: 10_000, keepNewest: true })).collect(body);

      body.write(flood);
      body.end('newest\n');

      const collected = await read;

      expect(collected).toMatchObject({ ended: true, full: false, droppedOldest: true });
      expect(collected.lines.at(-1)?.text).toBe('newest');
      expect(collected.lines.reduce((total, kept) => total + kept.text.length, 0)).toBeLessThan(4 * 1024 * 1024);
    });
  });
});
