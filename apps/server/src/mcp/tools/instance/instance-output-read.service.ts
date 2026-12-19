import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';

import { InstanceState } from '@libs/agent-protocol';
import { EventPartyType } from '@libs/dto';

import { ApiKey } from '@/core/api-key/entities/api-key.entity';

import { InstanceReadService } from './instance-read.service';
import { IOpenedOutput, InstanceOutputService } from '@/core/instance-output/instance-output.service';

import { McpFormat } from '../../common/mcp-format';
import { KnownSecrets } from '../../redaction/known-secrets';
import { OutputScrubber } from '../../redaction/output-scrubber';
import { McpTextAnswer } from '../../registration/mcp-text-answer';
import { OutputCollector } from './output/output-collector';
import { ICursorPosition, OutputCursor } from './output/output-cursor';
import { McpOutputHeader } from './schemas/instance';
import { IOutputReadRequest, IReadInstance } from './types/instance';
import { IStampedLine } from '@/core/instance-output/stamped-log-reader';

/** How far back a read reaches, within the most the node's relay will tail. */
export const OUTPUT_REACH_LINES = 5_000;

const DEADLINE_MS = 5_000;
const MS_PER_SECOND = 1000;

const LINE_MATCHED_LENGTH = 8_192;
const LINE_SHOWN_LENGTH = 2_000;
const BODY_MAX_LENGTH = 80_000;
const GROUP_SEPARATOR = '--';

const CONTEXT_REFUSED_MESSAGE = 'Give context only with contains.';
const WAIT_REFUSED_MESSAGE = 'Give waitSeconds only with after.';

interface IReadLine {
  /** Inherited from the line before where Docker wrote none, such as the rest of a line split for length. */
  stamp: string | null;

  date: Date | null;
  text: string;
}

interface IOutputWindow {
  lines: IStampedLine[];
  reachesStart: boolean;

  /** The read stopped at a limit, so lines may follow the newest one read. */
  full: boolean;

  saved: boolean;
}

type BodyEntry = { kind: 'line'; index: number; text: string } | { kind: 'separator'; text: string };

/**
 * Reads a container's output for an agent. Every line is cleared of terminal codes and scrubbed of secrets before it
 * is searched or cut, so neither a search nor a cut can reveal part of one.
 */
@Injectable()
export class InstanceOutputReadService {
  private readonly cursor = new OutputCursor();

  constructor(
    private readonly format: McpFormat,
    private readonly scrubber: OutputScrubber,
    private readonly instanceReadService: InstanceReadService,
    private readonly instanceOutputService: InstanceOutputService
  ) {}

  /** Records an event once the node has answered, so every read of live output is in the event log. */
  async read(request: IOutputReadRequest, caller: ApiKey): Promise<McpTextAnswer<McpOutputHeader>> {
    this.checkCombination(request);

    const after = request.after === undefined ? null : this.cursor.parse(request.after);

    const read = await this.instanceReadService.findWithThrow(request.instanceKey);
    const secrets = this.scrubber.knownSecretsOf(read.deployment);
    const plainTail = after === null && request.contains === undefined;
    const fetchLines = plainTail ? request.limit : OUTPUT_REACH_LINES;
    const waitSeconds = request.waitSeconds ?? 0;
    const needle = request.contains?.toLowerCase();

    const controller = new AbortController();

    try {
      const opened = await this.open(read, fetchLines, controller.signal);

      if (opened === null) {
        return this.answer(read, request, null, secrets, this.savedWindow(read));
      }

      await this.instanceOutputService.recordRead(read.instance, {
        actorType: EventPartyType.API_KEY,
        actorId: `${caller.id}`,
      });

      const collected = await new OutputCollector({
        lines: this.collectLines(fetchLines, after, request),
        deadlineMs: waitSeconds > 0 ? waitSeconds * MS_PER_SECOND : DEADLINE_MS,
        quietFromStart: opened.response.tailComplete,
        follow:
          after === null || waitSeconds === 0
            ? null
            : {
                wanted: line => this.wantedAfter(line, after, needle, secrets),
                lines: request.limit,
                trailing: request.context ?? 0,
              },
        keepNewest: after === null,
      }).collect(opened.response.stream);

      return this.answer(read, request, after, secrets, {
        lines: this.joinedSplits(collected.lines),
        reachesStart: opened.response.tailComplete && !collected.droppedOldest,
        full: collected.full,
        saved: false,
      });
    } finally {
      controller.abort();
    }
  }

  /**
   * After a cursor the tail alone can fill the reach, so the limit leaves room beyond it: for the lines asked for, or
   * for a follow a whole reach, since only its matches count toward limit.
   */
  private collectLines(fetchLines: number, after: ICursorPosition | null, request: IOutputReadRequest): number {
    if (after === null) {
      return fetchLines;
    }

    return fetchLines + ((request.waitSeconds ?? 0) > 0 ? OUTPUT_REACH_LINES : request.limit);
  }

  private checkCombination(request: IOutputReadRequest): void {
    if ((request.context ?? 0) > 0 && request.contains === undefined) {
      throw new BadRequestException(CONTEXT_REFUSED_MESSAGE);
    }

    if ((request.waitSeconds ?? 0) > 0 && request.after === undefined) {
      throw new BadRequestException(WAIT_REFUSED_MESSAGE);
    }
  }

  /** Null where a failed launch left no container, whose saved output stands in for it. */
  private async open(read: IReadInstance, tail: number, signal: AbortSignal): Promise<IOpenedOutput | null> {
    try {
      return await this.instanceOutputService.open(read.instance, tail, signal);
    } catch (error: unknown) {
      if (error instanceof NotFoundException && read.instance.instanceState === InstanceState.FAILED) {
        return null;
      }

      throw error;
    }
  }

  /** A line Docker split for length carries no stamp, and is joined back so no secret is scrubbed in halves. */
  private joinedSplits(lines: IStampedLine[]): IStampedLine[] {
    const joined: IStampedLine[] = [];

    for (const line of lines) {
      const previous = joined.at(-1);

      if (line.stamp === null && previous !== undefined) {
        joined[joined.length - 1] = { ...previous, text: previous.text + line.text };
      } else {
        joined.push(line);
      }
    }

    return joined;
  }

  /** A line newer than the cursor, and a match where the read searches, so a follow counts what limit counts. */
  private wantedAfter(
    line: IStampedLine,
    after: ICursorPosition,
    needle: string | undefined,
    secrets: KnownSecrets
  ): boolean {
    if ((line.stamp ?? '') <= after.stamp) {
      return false;
    }

    return needle === undefined || this.searchable(line.text, secrets).toLowerCase().includes(needle);
  }

  private savedWindow(read: IReadInstance): IOutputWindow {
    const lines = (read.instance.message ?? '')
      .split('\n')
      .filter(text => text.length > 0)
      .map(text => ({ stamp: null, date: null, text }));

    return { lines, reachesStart: false, full: false, saved: true };
  }

  private answer(
    read: IReadInstance,
    request: IOutputReadRequest,
    after: ICursorPosition | null,
    secrets: KnownSecrets,
    window: IOutputWindow
  ): McpTextAnswer<McpOutputHeader> {
    const lines = this.prepared(window.lines, secrets);
    const first = after === null ? 0 : this.firstAfter(lines, after);
    const needle = request.contains?.toLowerCase();
    const matches: number[] = [];

    for (let index = first; index < lines.length; index++) {
      if (needle === undefined || lines[index].text.toLowerCase().includes(needle)) {
        matches.push(index);
      }
    }

    const newestFirst = after === null;
    const chosen = newestFirst ? matches.slice(-request.limit) : matches.slice(0, request.limit);
    const entries = this.entries(lines, chosen, first, needle === undefined ? null : (request.context ?? 0));
    const kept = this.withinBudget(entries, newestFirst);
    const shown = kept.flatMap(entry => (entry.kind === 'line' ? [entry] : []));
    const lastShown = shown.at(-1);

    const cutLines = newestFirst && kept.length < entries.length;
    const more = !newestFirst && (matches.length > chosen.length || kept.length < entries.length || window.full);
    const oldestStamp = lines.find(line => line.stamp !== null)?.stamp ?? null;
    const missedLines = after !== null && !window.reachesStart && oldestStamp !== null && oldestStamp > after.stamp;
    // A larger limit reaches no further back, so only a search's match limit can leave older lines it would show.
    const olderExist =
      newestFirst && (matches.length > chosen.length || (needle === undefined && !window.reachesStart));

    const nextLine = more && lastShown !== undefined ? lastShown.index : lines.length - 1;
    const nextCursor = window.saved ? null : this.laterOf(this.positionOf(lines, nextLine), after);

    const header: McpOutputHeader = {
      instanceKey: read.instance.instanceKey,
      deploymentId: read.deployment.id,
      deploymentName: read.deployment.name,
      nodeName: read.node.name,
      state: read.instance.instanceState,
      lines: shown.length,
      reachesStart: window.reachesStart,
      more,
      missedLines,
      cutLines,
      nextCursor: nextCursor === null ? null : this.cursor.write(nextCursor),
      note: this.note({ window, shown: shown.length, olderExist, more }),
    };

    return new McpTextAnswer(header, kept.map(entry => entry.text).join('\n'));
  }

  private prepared(lines: IStampedLine[], secrets: KnownSecrets): IReadLine[] {
    let stamp: string | null = null;

    return lines.map(line => {
      stamp = line.stamp ?? stamp;

      return { stamp, date: line.date, text: this.searchable(line.text, secrets) };
    });
  }

  private searchable(text: string, secrets: KnownSecrets): string {
    return this.scrubber.scrub(this.format.plain(text), secrets).slice(0, LINE_MATCHED_LENGTH);
  }

  private firstAfter(lines: IReadLine[], after: ICursorPosition): number {
    let seenAtStamp = 0;

    for (let index = 0; index < lines.length; index++) {
      const stamp = lines[index].stamp ?? '';

      if (stamp > after.stamp) {
        return index;
      }

      if (stamp === after.stamp) {
        if (seenAtStamp >= after.seen) {
          return index;
        }

        seenAtStamp++;
      }
    }

    return lines.length;
  }

  private entries(lines: IReadLine[], chosen: number[], first: number, context: number | null): BodyEntry[] {
    const entries: BodyEntry[] = [];
    const matched = new Set(chosen);
    let previous: number | null = null;

    for (const index of chosen) {
      const from = Math.max(
        context === null ? index : index - context,
        first,
        previous === null ? first : previous + 1
      );
      const to = Math.min(context === null ? index : index + context, lines.length - 1);

      if (context !== null && previous !== null && from > previous + 1) {
        entries.push({ kind: 'separator', text: GROUP_SEPARATOR });
      }

      for (let line = from; line <= to; line++) {
        const marker = context === null ? '  ' : matched.has(line) ? ' : ' : ' - ';

        entries.push({ kind: 'line', index: line, text: this.rendered(lines[line], marker) });
      }

      previous = to;
    }

    return entries;
  }

  private rendered(line: IReadLine, marker: string): string {
    const text = this.format.text(line.text, LINE_SHOWN_LENGTH) ?? '';

    return line.date === null ? `${marker.trimStart()}${text}` : `${line.date.toISOString()}${marker}${text}`;
  }

  /**
   * Newest first drops the oldest lines to fit, and oldest first the newest, never leaving a separator at an end. Each
   * line counts as JSON escapes it with its newline, since the structured answer carries the body as a JSON string.
   */
  private withinBudget(entries: BodyEntry[], newestFirst: boolean): BodyEntry[] {
    const ordered = newestFirst ? entries.toReversed() : entries;
    const kept: BodyEntry[] = [];
    let length = 0;

    for (const entry of ordered) {
      length += JSON.stringify(entry.text).length;

      if (length > BODY_MAX_LENGTH) {
        break;
      }

      kept.push(entry);
    }

    while (kept.at(-1)?.kind === 'separator') {
      kept.pop();
    }

    return newestFirst ? kept.toReversed() : kept;
  }

  private positionOf(lines: IReadLine[], index: number): ICursorPosition | null {
    const stamp = lines[index]?.stamp ?? null;

    if (stamp === null) {
      return null;
    }

    return { stamp, seen: lines.slice(0, index + 1).filter(line => line.stamp === stamp).length };
  }

  /** A cursor never moves back, so a cursor ahead of every line read, as from a clock ahead of the node's, stays. */
  private laterOf(position: ICursorPosition | null, after: ICursorPosition | null): ICursorPosition | null {
    if (position === null || after === null) {
      return position ?? after;
    }

    const later = position.stamp === after.stamp ? position.seen > after.seen : position.stamp > after.stamp;

    return later ? position : after;
  }

  /** Says only what the header flags cannot: where the lines came from, and what to call next. */
  private note(read: { window: IOutputWindow; shown: number; olderExist: boolean; more: boolean }): string | null {
    const notes: string[] = [];

    if (read.window.saved) {
      notes.push('The container is gone; this is the output the node saved from the failed launch.');
    }

    if (read.shown > 0 && read.olderExist && !read.window.saved) {
      notes.push('Raise limit for older lines.');
    }

    if (read.more) {
      notes.push('Call again with after=<nextCursor> for the rest.');
    }

    return notes.length === 0 ? null : notes.join(' ');
  }
}
