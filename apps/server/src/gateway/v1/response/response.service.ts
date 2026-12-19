import { Injectable } from '@nestjs/common';
import { Response } from 'express';

import { BackendOperation } from '@libs/backends';
import { ResponseRequest } from '@libs/backends/openai';

import { ApiKey } from '@/core/api-key/entities/api-key.entity';

import { InferenceRequestService, JSON_TYPE } from '../../proxy/inference-request.service';
import { RelayProxyService } from '../../proxy/relay-proxy.service';

const ITEM_REFERENCE = 'item_reference';

@Injectable()
export class ResponseService {
  constructor(
    private readonly inferenceRequestService: InferenceRequestService,
    private readonly relayProxyService: RelayProxyService
  ) {}

  async respond(body: unknown, apiKey: ApiKey, response: Response): Promise<void> {
    const request = this.inferenceRequestService.parse(ResponseRequest, body);

    this.checkStateless(request);

    const resolved = await this.inferenceRequestService.resolve(request.model, BackendOperation.RESPONSES);
    const streaming = request.stream === true;

    this.inferenceRequestService.checkStreaming(resolved, streaming);

    await this.relayProxyService.proxy({
      resolved,
      apiKey,
      response,
      operation: BackendOperation.RESPONSES,
      upstreamBody: this.inferenceRequestService.jsonBody(resolved, request, resolved.mapping.responses?.request),
      contentType: JSON_TYPE,
      streaming,
    });
  }

  /** OpenAI stores a response unless told not to, so a client that leaves `store` out is served without it. */
  private checkStateless(request: ResponseRequest): void {
    const stateful = {
      previous_response_id: (request.previous_response_id ?? null) !== null,
      conversation: (request.conversation ?? null) !== null,
      background: request.background === true,
      store: request.store === true,
    };

    for (const [parameter, asked] of Object.entries(stateful)) {
      if (asked) {
        throw this.inferenceRequestService.unsupported(
          parameter,
          `The parameter '${parameter}' is not supported because the gateway does not store responses.`
        );
      }
    }

    if (Array.isArray(request.input) && request.input.some(item => item.type === ITEM_REFERENCE)) {
      throw this.inferenceRequestService.unsupported(
        'input',
        `Input items of type '${ITEM_REFERENCE}' are not supported because the gateway does not store responses.`
      );
    }
  }
}
