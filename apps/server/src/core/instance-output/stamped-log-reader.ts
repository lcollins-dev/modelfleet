import { StringDecoder } from 'node:string_decoder';

/** A line that never ends is split here, so it cannot grow the carry without bound. */
const LINE_SPLIT_CHARACTERS = 64 * 1024;

/** The prefix Docker writes with `timestamps`, such as `2026-10-15T14:02:11.123456789Z `, its fraction trimmed of zeros. */
const TIMESTAMP_PATTERN = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})((?:\.\d+)?)(Z|[+-]\d{2}:\d{2}) /;

const STAMP_FRACTION_DIGITS = 9;
const DATE_FRACTION_DIGITS = 3;
const SECONDS_LENGTH = 'YYYY-MM-DDTHH:MM:SS'.length;

export interface IStampedLine {
  /** Docker's stamp in UTC, its fraction padded to nine digits, so two stamps order as strings. */
  stamp: string | null;

  date: Date | null;

  /** Uncut, without its stamp or a trailing carriage return. */
  text: string;
}

/** One per stream, since it carries a partial line between chunks. */
export class StampedLogReader {
  private readonly decoder = new StringDecoder('utf8');

  private carry = '';
  private midLine = false;

  /** The last line `write` returned was split for length, so the lines that continue it are still to come. */
  get endsMidLine(): boolean {
    return this.midLine;
  }

  write(chunk: Buffer): IStampedLine[] {
    const raws = `${this.carry}${this.decoder.write(chunk)}`.split('\n');
    this.carry = raws.pop() ?? '';

    const lines = raws.map(raw => this.lineOf(raw));

    if (this.carry.length > LINE_SPLIT_CHARACTERS) {
      lines.push(this.lineOf(this.carry));
      this.carry = '';
      this.midLine = true;
    } else if (lines.length > 0) {
      this.midLine = false;
    }

    return lines;
  }

  /** A partial line left at the end is a line of its own. */
  end(): IStampedLine[] {
    const rest = `${this.carry}${this.decoder.end()}`;

    this.carry = '';

    return rest.length > 0 ? [this.lineOf(rest)] : [];
  }

  private lineOf(raw: string): IStampedLine {
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    const match = TIMESTAMP_PATTERN.exec(line);

    if (match === null) {
      return { stamp: null, date: null, text: line };
    }

    const [prefix, seconds, fraction, zone] = match;
    const digits = fraction.slice(1);
    const date = new Date(
      `${seconds}.${digits.padEnd(DATE_FRACTION_DIGITS, '0').slice(0, DATE_FRACTION_DIGITS)}${zone}`
    );
    const text = line.slice(prefix.length);

    if (Number.isNaN(date.getTime())) {
      return { stamp: null, date: null, text };
    }

    const stamp = `${date.toISOString().slice(0, SECONDS_LENGTH)}.${digits.padEnd(STAMP_FRACTION_DIGITS, '0').slice(0, STAMP_FRACTION_DIGITS)}Z`;

    return { stamp, date, text };
  }
}
