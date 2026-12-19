import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';

import { OutputCursor } from './output-cursor';

const STAMP = '2026-10-15T14:02:11.123456789Z';

describe('OutputCursor', () => {
  const cursor = new OutputCursor();

  it('reads back a cursor it wrote', () => {
    expect(cursor.parse(cursor.write({ stamp: STAMP, seen: 3 }))).toEqual({ stamp: STAMP, seen: 3 });
  });

  it.each([
    ['2026-10-15T14:02:11Z', '2026-10-15T14:02:11.000000000Z'],
    ['2026-10-15T14:02:11.5Z', '2026-10-15T14:02:11.500000000Z'],
    ['2026-10-15T15:02+01:00', '2026-10-15T14:02:00.000000000Z'],
  ])('reads the date %j as a position in UTC that has seen nothing', (after, stamp) => {
    expect(cursor.parse(after)).toEqual({ stamp, seen: 0 });
  });

  it.each(['', 'yesterday', '2026-10-15', '2026-13-45T99:99:99Z', `${STAMP}#`, `${STAMP}#x`, '1734567890'])(
    'refuses %j, naming what to give',
    after => {
      expect(() => cursor.parse(after)).toThrow(
        new BadRequestException('Use a previous nextCursor or an ISO 8601 date.')
      );
    }
  );
});
