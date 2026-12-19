import { Readable, Writable } from 'node:stream';
import { Observable, Subscriber } from 'rxjs';

import { InstanceOutputEndReason, InstanceOutputFrameDto, InstanceOutputLineDto } from '@libs/dto';

import { IStampedLine, StampedLogReader } from '@/core/instance-output/stamped-log-reader';

const BATCH_MS = 250;

const LINE_MAX_CHARACTERS = 8192;

const PENDING_MAX_CHARACTERS = 1024 * 1024;

/** One per viewer's stream, since it carries a partial line from one chunk to the next. */
export class InstanceOutputReader {
  private readonly reader = new StampedLogReader();

  private pending: InstanceOutputLineDto[] = [];
  private pendingCharacters = 0;

  /**
   * Stops reading the body while lines are backed up here or in the viewer's response, so a flood stalls the node's
   * follow rather than filling the server. Nothing is dropped. Unsubscribing destroys the body.
   */
  frames(body: Readable, viewer: Writable): Observable<InstanceOutputFrameDto> {
    return new Observable<InstanceOutputFrameDto>(subscriber => {
      const holdWhileBackedUp = () => {
        if (this.pendingCharacters > PENDING_MAX_CHARACTERS || viewer.writableNeedDrain) {
          body.pause();
        } else if (body.isPaused()) {
          body.resume();
        }
      };

      const timer = setInterval(() => {
        this.emit(subscriber, this.flush());
        holdWhileBackedUp();
      }, BATCH_MS);

      viewer.on('drain', holdWhileBackedUp);

      body.on('data', (chunk: Buffer) => {
        this.write(chunk);
        holdWhileBackedUp();
      });

      body.on('end', () => {
        clearInterval(timer);

        for (const frame of this.end()) {
          subscriber.next(frame);
        }

        subscriber.complete();
      });

      body.on('error', (error: Error) => {
        clearInterval(timer);

        this.emit(subscriber, this.flush());
        subscriber.error(error);
      });

      return () => {
        clearInterval(timer);
        viewer.off('drain', holdWhileBackedUp);
        body.destroy();
      };
    });
  }

  write(chunk: Buffer): void {
    for (const line of this.reader.write(chunk)) {
      this.take(line);
    }
  }

  flush(): InstanceOutputFrameDto | null {
    if (this.pending.length === 0) {
      return null;
    }

    const frame: InstanceOutputFrameDto = { kind: 'lines', lines: this.pending };

    this.pending = [];
    this.pendingCharacters = 0;

    return frame;
  }

  /** Flushes a partial line left at the end as a line of its own. */
  end(): InstanceOutputFrameDto[] {
    for (const line of this.reader.end()) {
      this.take(line);
    }

    const last = this.flush();
    const ended: InstanceOutputFrameDto = { kind: 'ended', reason: InstanceOutputEndReason.EXITED };

    return last === null ? [ended] : [last, ended];
  }

  private emit(subscriber: Subscriber<InstanceOutputFrameDto>, frame: InstanceOutputFrameDto | null): void {
    if (frame !== null) {
      subscriber.next(frame);
    }
  }

  /** A blank line still counts its newline, so a flood of them is bounded too. */
  private take(stamped: IStampedLine): void {
    const line: InstanceOutputLineDto = {
      date: stamped.date === null ? null : stamped.date.toISOString(),
      text: stamped.text.slice(0, LINE_MAX_CHARACTERS),
      cut: stamped.text.length > LINE_MAX_CHARACTERS,
    };

    this.pending.push(line);
    this.pendingCharacters += line.text.length + 1;
  }
}
