import { beforeEach, describe, expect, it } from 'vitest';

import { StampedLogReader } from './stamped-log-reader';

const STAMP = '2026-10-15T14:02:11.123456789Z';

describe('StampedLogReader', () => {
  let reader: StampedLogReader;

  beforeEach(() => {
    reader = new StampedLogReader();
  });

  const textsOf = (chunk: string) => reader.write(Buffer.from(chunk)).map(line => line.text);

  it('reads the stamp, its date to the millisecond and the text after it', () => {
    expect(reader.write(Buffer.from(`${STAMP} loaded\n`))).toEqual([
      { stamp: STAMP, date: new Date('2026-10-15T14:02:11.123Z'), text: 'loaded' },
    ]);
  });

  it('pads a stamp whose fraction Docker trimmed, and writes it in UTC, so stamps order as strings', () => {
    const stamps = reader
      .write(Buffer.from('2026-10-15T14:02:11Z a\n2026-10-15T14:02:11.5Z b\n2026-10-15T15:02:11.25+01:00 c\n'))
      .map(line => line.stamp);

    expect(stamps).toEqual([
      '2026-10-15T14:02:11.000000000Z',
      '2026-10-15T14:02:11.500000000Z',
      '2026-10-15T14:02:11.250000000Z',
    ]);
    expect(stamps.toSorted()).toEqual([stamps[0], stamps[2], stamps[1]]);
  });

  it('decodes a character split across chunks', () => {
    const bytes = Buffer.from('loading ☀ weights\n');
    const split = bytes.indexOf(0xe2) + 1;

    expect(reader.write(bytes.subarray(0, split))).toEqual([]);
    expect(reader.write(bytes.subarray(split)).map(line => line.text)).toEqual(['loading ☀ weights']);
  });

  it('carries a partial line until its newline arrives', () => {
    expect(textsOf('first\nsec')).toEqual(['first']);
    expect(textsOf('ond\n')).toEqual(['second']);
  });

  it('drops the carriage return a terminal writes before the newline', () => {
    expect(textsOf(`${STAMP} ready\r\n`)).toEqual(['ready']);
  });

  it('reads a line without a timestamp as unstamped and whole', () => {
    expect(reader.write(Buffer.from('no stamp here\n'))).toEqual([{ stamp: null, date: null, text: 'no stamp here' }]);
  });

  it('keeps an empty line, since a blank line is part of the output', () => {
    expect(textsOf(`${STAMP} \n`)).toEqual(['']);
  });

  it('returns a long line uncut', () => {
    expect(textsOf(`${'a'.repeat(9000)}\n`)[0]).toHaveLength(9000);
  });

  it('splits a line that never ends once it passes 64K characters, and reads on from there', () => {
    const lines = [
      ...reader.write(Buffer.from('x'.repeat(70 * 1024))),
      ...reader.write(Buffer.from('y'.repeat(1024))),
      ...reader.write(Buffer.from('z\nnext\n')),
    ];

    expect(lines.map(line => [line.text.slice(0, 1), line.text.length])).toEqual([
      ['x', 70 * 1024],
      ['y', 1025],
      ['n', 4],
    ]);
  });

  it('says the last line read was split for length until a line ends', () => {
    reader.write(Buffer.from('x'.repeat(70 * 1024)));

    expect(reader.endsMidLine).toBe(true);

    reader.write(Buffer.from('y'.repeat(1024)));

    expect(reader.endsMidLine).toBe(true);

    reader.write(Buffer.from('z\n'));

    expect(reader.endsMidLine).toBe(false);
  });

  it('ends with a partial line left over as a line of its own', () => {
    reader.write(Buffer.from('first\nlast words'));

    expect(reader.end().map(line => line.text)).toEqual(['last words']);
    expect(reader.end()).toEqual([]);
  });
});
