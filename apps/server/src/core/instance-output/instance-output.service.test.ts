import {
  BadGatewayException,
  ConflictException,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { EventPartyType, EventSeverity, EventType } from '@libs/dto';

import { AgentConnectionService } from '../agent/agent-connection.service';
import { RelayClientService, RelayUnreachableError } from '../agent/relay-client.service';
import { EventService } from '../event/event.service';
import { InstanceOutputService } from './instance-output.service';

import { buildDeployment, TEST_DEPLOYMENT_ID } from '@/test/deployment.factory';
import { buildInstance, TEST_INSTANCE_KEY } from '@/test/instance.factory';
import { buildNode, TEST_NODE_ID } from '@/test/node.factory';

const RELAY = { url: 'http://127.0.0.1:3040', token: 'a-relay-token-long-enough-for-the-schema' };

describe('InstanceOutputService', () => {
  let agentConnectionService: { relayFor: ReturnType<typeof vi.fn> };
  let relayClientService: { logs: ReturnType<typeof vi.fn> };
  let eventService: { recordEvent: ReturnType<typeof vi.fn> };
  let body: PassThrough;
  let service: InstanceOutputService;

  const resident = () => buildInstance({ deployment: buildDeployment(), node: buildNode() });

  const answering = (status: number, tailComplete = false) => {
    relayClientService.logs.mockResolvedValue({ status, tailComplete, stream: body });
  };

  const open = () => service.open(resident(), 200, new AbortController().signal);

  beforeEach(() => {
    body = new PassThrough();
    agentConnectionService = { relayFor: vi.fn().mockReturnValue(RELAY) };
    relayClientService = { logs: vi.fn() };
    eventService = { recordEvent: vi.fn().mockResolvedValue(undefined) };

    answering(200);

    service = new InstanceOutputService(
      agentConnectionService as unknown as AgentConnectionService,
      eventService as unknown as EventService,
      relayClientService as unknown as RelayClientService
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('open', () => {
    it("asks the instance's node for the tail, and answers with the stream and the instance's parties", async () => {
      answering(200, true);

      const opened = await open();

      expect(relayClientService.logs).toHaveBeenCalledWith(
        expect.objectContaining({ relay: RELAY, instanceKey: TEST_INSTANCE_KEY, tail: 200 })
      );
      expect(opened).toMatchObject({
        response: { status: 200, tailComplete: true, stream: body },
        deployment: { id: TEST_DEPLOYMENT_ID },
        node: { id: TEST_NODE_ID },
      });
    });

    it('refuses as a conflict where the node holds no session', async () => {
      agentConnectionService.relayFor.mockReturnValue(null);

      const refusal = open();

      await expect(refusal).rejects.toBeInstanceOf(ConflictException);
      await expect(refusal).rejects.toThrow('disconnected');
      expect(relayClientService.logs).not.toHaveBeenCalled();
    });

    it('refuses as not found where the node holds no container for the instance', async () => {
      answering(404);

      const refusal = open();

      await expect(refusal).rejects.toBeInstanceOf(NotFoundException);
      await expect(refusal).rejects.toThrow('container for this instance was not found');
    });

    it('refuses as a bad gateway where the relay answers with anything else', async () => {
      answering(503);
      body.end('{"error":{"code":"docker_unavailable"}}');

      await expect(open()).rejects.toBeInstanceOf(BadGatewayException);
    });

    it('refuses as a bad gateway where the relay cannot be reached', async () => {
      relayClientService.logs.mockRejectedValue(new RelayUnreachableError(new Error('connect ECONNREFUSED')));

      await expect(open()).rejects.toBeInstanceOf(BadGatewayException);
    });

    it('fails, without asking the node, for an instance read without its parties', async () => {
      vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

      await expect(service.open(buildInstance(), 200, new AbortController().signal)).rejects.toBeInstanceOf(
        InternalServerErrorException
      );
      expect(relayClientService.logs).not.toHaveBeenCalled();
    });
  });

  describe('recordRead', () => {
    it.each([
      [EventPartyType.USER, '7'],
      [EventPartyType.API_KEY, '21'],
    ] as const)('records the read against the deployment, with a %s as actor', async (actorType, actorId) => {
      await service.recordRead(resident(), { actorType, actorId });

      expect(eventService.recordEvent).toHaveBeenCalledWith(EventType.INSTANCE_OUTPUT_READ, EventSeverity.INFO, {
        actorType,
        actorId,
        subjectType: EventPartyType.DEPLOYMENT,
        subjectId: `${TEST_DEPLOYMENT_ID}`,
        message: 'Read the output of an instance of **llama-chat** on **rig-01**',
        detail: { name: 'llama-chat', instanceKey: TEST_INSTANCE_KEY, nodeId: TEST_NODE_ID, nodeName: 'rig-01' },
      });
    });
  });
});
