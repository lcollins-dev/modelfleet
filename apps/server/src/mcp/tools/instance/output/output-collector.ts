import { Readable } from 'node:stream';

import { IStampedLine, StampedLogReader } from '@/core/instance-output/stamped-log-reader';

/** The node sends a tail at once and then only what the container writes, so a pause this long ends the tail. */
const QUIET_MS = 300;

const CHARACTERS_MAX = 4 * 1024 * 1024;

export interface ICollectLimits {
  lines: number;
  deadlineMs: number;

  /** The tail reaches the container's start, so a quiet start means there is nothing to read. */
  quietFromStart: boolean;

  /** While set, no quiet pause ends the read, which runs to the deadline or until enough wanted lines arrive. */
  follow: ICollectFollow | null;

  /** Past 4 Mi characters, drops the oldest lines and reads on, where otherwise the read stops there. */
  keepNewest: boolean;
}

export interface ICollectFollow {
  /** Asked of each line once whole, so a line split for length is judged as one. */
  wanted: (line: IStampedLine) => boolean;

  /** Wanted lines that end the read before the deadline. */
  lines: number;

  /** Lines to read on past the last wanted one, so its context arrives with it. */
  trailing: number;
}

export interface ICollectedOutput {
  lines: IStampedLine[];

  ended: boolean;

  /** The read stopped at its line or size limit, so more lines may follow those read. */
  full: boolean;

  droppedOldest: boolean;
}

/**
 * Reads lines from a node's following stream until the first of: the line limit, the stream's end, a quiet pause (or
 * enough wanted lines, when following), the deadline or 4 Mi characters. One per read, since its reader carries a
 * partial line between chunks. Destroys the body once done.
 */
export class OutputCollector {
  private readonly reader = new StampedLogReader();
  private readonly lines: IStampedLine[] = [];
  private characters = 0;
  private wantedLines = 0;
  private trailingLines = 0;
  private droppedOldest = false;

  /** A line the reader split for length, held until the rest of it arrives. */
  private unfinished: IStampedLine | null = null;

  constructor(private readonly limits: ICollectLimits) {}

  collect(body: Readable): Promise<ICollectedOutput> {
    return new Promise(resolve => {
      let quiet: NodeJS.Timeout | null = null;
      let settled = false;

      const finish = (ended: boolean, full: boolean) => {
        if (settled) {
          return;
        }

        settled = true;
        clearTimeout(deadline);
        clearTimeout(quiet ?? undefined);
        body.off('data', onData);
        body.off('end', onEnd);
        body.off('error', onError);
        body.on('error', () => undefined);
        body.destroy();

        if (ended) {
          this.lines.push(...this.reader.end());
        }

        resolve({ lines: this.lines.slice(0, this.limits.lines), ended, full, droppedOldest: this.droppedOldest });
      };

      const armQuiet = () => {
        clearTimeout(quiet ?? undefined);

        if (this.limits.follow === null) {
          quiet = setTimeout(() => finish(false, false), QUIET_MS);
        }
      };

      const onData = (chunk: Buffer) => {
        const lines = this.reader.write(chunk);

        this.lines.push(...lines);
        this.characters += lines.reduce((total, line) => total + line.text.length, 0);
        this.countWanted(lines);

        if (this.limits.keepNewest) {
          this.dropOldestPastLimit();
        }

        if (this.lines.length >= this.limits.lines || this.characters >= CHARACTERS_MAX) {
          finish(false, true);
        } else if (this.followDone()) {
          finish(false, false);
        } else {
          armQuiet();
        }
      };

      const onEnd = () => finish(true, false);
      const onError = () => finish(false, false);

      const deadline = setTimeout(() => finish(false, false), this.limits.deadlineMs);

      body.on('data', onData);
      body.on('end', onEnd);
      body.on('error', onError);

      if (this.limits.quietFromStart) {
        armQuiet();
      }
    });
  }

  private countWanted(lines: IStampedLine[]): void {
    const follow = this.limits.follow;

    if (follow === null) {
      return;
    }

    for (const line of lines) {
      if (line.stamp === null && this.unfinished !== null) {
        this.unfinished = { ...this.unfinished, text: this.unfinished.text + line.text };
      } else {
        if (this.unfinished !== null) {
          this.countWhole(this.unfinished, follow);
        }

        this.unfinished = line;
      }
    }

    if (this.unfinished !== null && !this.reader.endsMidLine) {
      this.countWhole(this.unfinished, follow);
      this.unfinished = null;
    }
  }

  private countWhole(line: IStampedLine, follow: ICollectFollow): void {
    if (this.wantedLines >= follow.lines) {
      this.trailingLines++;
    } else if (follow.wanted(line)) {
      this.wantedLines++;
    }
  }

  private followDone(): boolean {
    const follow = this.limits.follow;

    return follow !== null && this.wantedLines >= follow.lines && this.trailingLines >= follow.trailing;
  }

  private dropOldestPastLimit(): void {
    let dropped = 0;

    while (this.characters >= CHARACTERS_MAX && dropped < this.lines.length) {
      this.characters -= this.lines[dropped].text.length;
      dropped++;
    }

    if (dropped > 0) {
      this.lines.splice(0, dropped);
      this.droppedOldest = true;
    }
  }
}
