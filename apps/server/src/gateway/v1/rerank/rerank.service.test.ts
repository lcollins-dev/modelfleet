import { HttpStatus } from '@nestjs/common';
import { Response } from 'express';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { BackendOperation, StreamDialect } from '@libs/backends';
import { OpenAiError } from '@libs/backends/openai';

import { ApiKey } from '@/core/api-key/entities/api-key.entity';
import { Deployment } from '@/core/deployment/entities/deployment.entity';

import { InferenceRequestService } from '../../proxy/inference-request.service';
import { IProxiedCall, RelayProxyService } from '../../proxy/relay-proxy.service';
import { RerankService } from './rerank.service';
import { DeploymentResolverService, IResolvedDeployment } from '@/core/inference/deployment-resolver.service';

import { OpenAiHttpException } from '../../errors/openai-http.exception';

const RERANK_REQUEST = { model: 'bge-reranker', query: 'What is a snake?', documents: ['A python', 'A pie'], top_n: 1 };

const RESOLVED = {
  deployment: { id: 3, name: 'bge-reranker' } as Deployment,
  backend: 'llama.cpp',
  capability: { path: '/v1/rerank', responseFormats: null, streaming: StreamDialect.NONE },
  mapping: {},
} as unknown as IResolvedDeployment;

describe('RerankService', () => {
  let deploymentResolverService: { resolve: ReturnType<typeof vi.fn> };
  let relayProxyService: { proxy: ReturnType<typeof vi.fn> };
  let rerankService: RerankService;

  const rerank = (body: object): Promise<void> => rerankService.rerank(body, { id: 1 } as ApiKey, {} as Response);

  const refusalOf = async (body: object): Promise<{ status: number; error: OpenAiError['error'] }> => {
    try {
      await rerank(body);
    } catch (error: unknown) {
      const exception = error as OpenAiHttpException;

      return { status: exception.getStatus(), error: (exception.getResponse() as OpenAiError).error };
    }

    throw new Error('The request was expected to be refused');
  };

  beforeEach(() => {
    deploymentResolverService = { resolve: vi.fn().mockResolvedValue({ resolved: RESOLVED, refusal: null }) };
    relayProxyService = { proxy: vi.fn().mockResolvedValue(undefined) };

    rerankService = new RerankService(
      new InferenceRequestService(deploymentResolverService as unknown as DeploymentResolverService),
      relayProxyService as unknown as RelayProxyService
    );
  });

  it('resolves the model for rerank, and relays the request and the answer unmapped and whole', async () => {
    await rerank(RERANK_REQUEST);

    const [call] = relayProxyService.proxy.mock.calls[0] as [IProxiedCall];

    expect(JSON.parse(call.upstreamBody.toString())).toEqual(RERANK_REQUEST);
    expect(call).toMatchObject({ operation: BackendOperation.RERANK, streaming: false });
    expect(call.mapBody).toBeUndefined();
    expect(call.mapChunk).toBeUndefined();

    expect(deploymentResolverService.resolve).toHaveBeenCalledWith('bge-reranker', BackendOperation.RERANK);
  });

  it('refuses a request without a query before resolving the model', async () => {
    const { status } = await refusalOf({ model: 'bge-reranker', documents: ['A python'] });

    expect(status).toBe(HttpStatus.BAD_REQUEST);
    expect(deploymentResolverService.resolve).not.toHaveBeenCalled();
  });
});
