import {
  BadGatewayException,
  ConflictException,
  HttpStatus,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { text } from 'node:stream/consumers';

import { AgentRelay } from '@libs/agent-protocol';
import { EventPartyType, EventSeverity, EventType } from '@libs/dto';

import { Deployment } from '../deployment/entities/deployment.entity';
import { Instance } from '../instance/entities/instance.entity';
import { Node } from '../node/entities/node.entity';

import { AgentConnectionService } from '../agent/agent-connection.service';
import { IRelayLogsResponse, RelayClientService } from '../agent/relay-client.service';
import { EventService, IEventActor } from '../event/event.service';

const NODE_NOT_CONNECTED_MESSAGE = 'Cannot load output because the node is disconnected';
const NO_CONTAINER_MESSAGE =
  'The container for this instance was not found. Its image may still be downloading, or the container may have been removed';
const RELAY_FAILED_MESSAGE = 'Could not retrieve output from the node. Try again in a moment';

const LOGGED_BODY_CHARACTERS = 500;

export interface IOpenedOutput {
  response: IRelayLogsResponse;
  deployment: Deployment;
  node: Node;
}

@Injectable()
export class InstanceOutputService {
  private readonly logger = new Logger(InstanceOutputService.name);

  constructor(
    private readonly agentConnectionService: AgentConnectionService,
    private readonly eventService: EventService,
    private readonly relayClientService: RelayClientService
  ) {}

  /**
   * Needs the instance's deployment and node relations loaded. The body follows the container until `signal` aborts,
   * so the caller aborts it once done reading.
   */
  async open(instance: Instance, tail: number, signal: AbortSignal): Promise<IOpenedOutput> {
    const { deployment, node } = this.partiesOf(instance);
    const relay = this.agentConnectionService.relayFor(instance.nodeId);

    if (relay === null) {
      throw new ConflictException(NODE_NOT_CONNECTED_MESSAGE);
    }

    const response = await this.openLogs(relay, instance.instanceKey, tail, signal);

    return { response, deployment, node };
  }

  /** Needs the instance's deployment and node relations loaded. */
  recordRead(instance: Instance, reader: IEventActor): Promise<void> {
    const { deployment, node } = this.partiesOf(instance);

    return this.eventService.recordEvent(EventType.INSTANCE_OUTPUT_READ, EventSeverity.INFO, {
      ...reader,
      subjectType: EventPartyType.DEPLOYMENT,
      subjectId: `${deployment.id}`,
      message: `Read the output of an instance of **${deployment.name}** on **${node.name}**`,
      detail: { name: deployment.name, instanceKey: instance.instanceKey, nodeId: node.id, nodeName: node.name },
    });
  }

  private partiesOf(instance: Instance): { deployment: Deployment; node: Node } {
    const { deployment, node } = instance;

    if (deployment === undefined || node === undefined) {
      this.logger.error({ instanceKey: instance.instanceKey }, 'partiesOf(): An instance was read without its parties');

      throw new InternalServerErrorException();
    }

    return { deployment, node };
  }

  private async openLogs(
    relay: AgentRelay,
    instanceKey: string,
    tail: number,
    signal: AbortSignal
  ): Promise<IRelayLogsResponse> {
    let response: IRelayLogsResponse;

    try {
      response = await this.relayClientService.logs({ relay, instanceKey, tail, signal });
    } catch (error: unknown) {
      if (!signal.aborted) {
        this.logger.error({ error, instanceKey }, 'openLogs(): The node relay could not be reached');
      }

      throw new BadGatewayException(RELAY_FAILED_MESSAGE);
    }

    if (response.status === HttpStatus.OK) {
      return response;
    }

    if (response.status === HttpStatus.NOT_FOUND) {
      response.stream.resume();

      throw new NotFoundException(NO_CONTAINER_MESSAGE);
    }

    const body = await text(response.stream).catch(() => '');

    this.logger.error(
      { instanceKey, status: response.status, body: body.slice(0, LOGGED_BODY_CHARACTERS) },
      "openLogs(): The node relay refused to read the instance's output"
    );

    throw new BadGatewayException(RELAY_FAILED_MESSAGE);
  }
}
