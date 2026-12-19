import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Writable } from 'node:stream';
import { Observable, catchError, concat, finalize, of } from 'rxjs';

import { EventPartyType, InstanceOutputEndReason, InstanceOutputFrameDto } from '@libs/dto';

import { ConfigService } from '@/config/config.service';
import { InstanceOutputService } from '@/core/instance-output/instance-output.service';
import { InstanceService } from '@/core/instance/instance.service';

import { InstanceOutputReader } from './instance-output-reader';

const INSTANCE_MISSING_MESSAGE = 'This instance does not exist';

export interface IOutputViewer {
  userId: number;

  /** Aborts once the viewer has gone, even while the stream is still opening. */
  signal: AbortSignal;

  response: Writable;
}

@Injectable()
export class InstanceOutputAdminService {
  private readonly logger = new Logger(InstanceOutputAdminService.name);

  constructor(
    private readonly configService: ConfigService,
    private readonly instanceService: InstanceService,
    private readonly instanceOutputService: InstanceOutputService
  ) {}

  /**
   * Refuses before the stream opens, so a viewer reads why rather than a stream that closes at once. Records the read
   * once the node has answered, so every stream opened is recorded, a reconnect's included. The relay request lives
   * until the viewer's signal aborts it or the stream is unsubscribed. Ends with an `ended` frame however the node's
   * stream stops, so the viewer does not reconnect and record another read.
   */
  async watchOutput(
    deploymentId: number,
    instanceKey: string,
    viewer: IOutputViewer
  ): Promise<Observable<InstanceOutputFrameDto>> {
    const instance = await this.instanceService.findInDeployment(deploymentId, instanceKey);

    if (instance === null) {
      throw new NotFoundException(INSTANCE_MISSING_MESSAGE);
    }

    const tailLines = this.configService.instanceOutputTailLines;

    const controller = new AbortController();
    const signal = AbortSignal.any([viewer.signal, controller.signal]);

    const { response } = await this.instanceOutputService.open(instance, tailLines, signal);

    try {
      await this.instanceOutputService.recordRead(instance, {
        actorType: EventPartyType.USER,
        actorId: `${viewer.userId}`,
      });
    } catch (error: unknown) {
      controller.abort();

      throw error;
    }

    const lines = new InstanceOutputReader().frames(response.stream, viewer.response).pipe(
      catchError((error: unknown) => {
        if (!signal.aborted) {
          this.logger.warn({ error, instanceKey }, "watchOutput(): The node's output stream broke off");
        }

        return of<InstanceOutputFrameDto>({ kind: 'ended', reason: InstanceOutputEndReason.LOST });
      })
    );

    return concat(
      of<InstanceOutputFrameDto>({ kind: 'opened', tailLines, complete: response.tailComplete }),
      lines
    ).pipe(finalize(() => controller.abort()));
  }
}
