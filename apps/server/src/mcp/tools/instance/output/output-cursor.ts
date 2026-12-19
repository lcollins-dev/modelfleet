import { BadRequestException } from '@nestjs/common';

export const CURSOR_REFUSED_MESSAGE = 'Use a previous nextCursor or an ISO 8601 date.';

const CURSOR_PATTERN = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{9}Z)#(\d{1,9})$/;
const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})$/;

const SECONDS_LENGTH = 'YYYY-MM-DDTHH:MM:SS'.length;
const MS_DIGITS = 3;
const STAMP_FRACTION_DIGITS = 9;

export interface ICursorPosition {
  /** A stamp as `StampedLogReader` writes it, so positions order as strings. */
  stamp: string;

  /** How many lines at exactly `stamp` were already returned, since several lines can share one. */
  seen: number;
}

export class OutputCursor {
  write(position: ICursorPosition): string {
    return `${position.stamp}#${position.seen}`;
  }

  parse(after: string): ICursorPosition {
    const cursor = CURSOR_PATTERN.exec(after);

    if (cursor !== null) {
      return { stamp: cursor[1], seen: parseInt(cursor[2], 10) };
    }

    const date = ISO_DATE_PATTERN.test(after) ? new Date(after) : null;

    if (date === null || Number.isNaN(date.getTime())) {
      throw new BadRequestException(CURSOR_REFUSED_MESSAGE);
    }

    const iso = date.toISOString();
    const milliseconds = iso.slice(SECONDS_LENGTH + 1, SECONDS_LENGTH + 1 + MS_DIGITS);

    return { stamp: `${iso.slice(0, SECONDS_LENGTH)}.${milliseconds.padEnd(STAMP_FRACTION_DIGITS, '0')}Z`, seen: 0 };
  }
}
