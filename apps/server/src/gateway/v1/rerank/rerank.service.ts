import { Injectable } from '@nestjs/common';
import { Response } from 'express';

import { BackendOperation } from '@libs/backends';

import { ApiKey } from '@/core/api-key/entities/api-key.entity';

import { InferenceRequestService, JSON_TYPE } from '../../proxy/inference-request.service';
import { RelayProxyService } from '../../proxy/relay-proxy.service';

import { rerankRequestSchema } from './rerank-request';

@Injectable()
export class RerankService {
  constructor(
    private readonly inferenceRequestService: InferenceRequestService,
    private readonly relayProxyService: RelayProxyService
  ) {}

  async rerank(body: unknown, apiKey: ApiKey, response: Response): Promise<void> {
    const request = this.inferenceRequestService.parse(rerankRequestSchema, body);
    const resolved = await this.inferenceRequestService.resolve(request.model, BackendOperation.RERANK);

    await this.relayProxyService.proxy({
      resolved,
      apiKey,
      response,
      operation: BackendOperation.RERANK,
      upstreamBody: this.inferenceRequestService.jsonBody(resolved, request),
      contentType: JSON_TYPE,
      streaming: false,
    });
  }
}
