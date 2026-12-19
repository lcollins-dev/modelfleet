import { HttpStatus } from '@nestjs/common';
import { Response } from 'express';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { BackendOperation, StreamDialect } from '@libs/backends';
import { OpenAiError } from '@libs/backends/openai';

import { ApiKey } from '@/core/api-key/entities/api-key.entity';
import { Deployment } from '@/core/deployment/entities/deployment.entity';

import { InferenceRequestService } from '../../proxy/inference-request.service';
import { IProxiedCall, RelayProxyService } from '../../proxy/relay-proxy.service';
import { ResponseService } from './response.service';
import { DeploymentResolverService, IResolvedDeployment } from '@/core/inference/deployment-resolver.service';

import { OpenAiHttpException } from '../../errors/openai-http.exception';

const RESPONSE_REQUEST = { model: 'chat-8b', input: 'hi' };

const resolvedWith = (streaming: StreamDialect): IResolvedDeployment =>
  ({
    deployment: { id: 3, name: 'chat-8b' } as Deployment,
    backend: 'llama.cpp',
    capability: { path: '/v1/responses', responseFormats: null, streaming },
    mapping: { responses: { request: (request: object) => ({ ...request, mapped: true }) } },
  }) as unknown as IResolvedDeployment;

describe('ResponseService', () => {
  let deploymentResolverService: { resolve: ReturnType<typeof vi.fn> };
  let relayProxyService: { proxy: ReturnType<typeof vi.fn> };
  let responseService: ResponseService;

  const respond = (body: object): Promise<void> => responseService.respond(body, { id: 1 } as ApiKey, {} as Response);

  const refusalOf = async (body: object): Promise<{ status: number; error: OpenAiError['error'] }> => {
    try {
      await respond(body);
    } catch (error: unknown) {
      const exception = error as OpenAiHttpException;

      return { status: exception.getStatus(), error: (exception.getResponse() as OpenAiError).error };
    }

    throw new Error('The request was expected to be refused');
  };

  beforeEach(() => {
    deploymentResolverService = {
      resolve: vi.fn().mockResolvedValue({ resolved: resolvedWith(StreamDialect.OPENAI), refusal: null }),
    };
    relayProxyService = { proxy: vi.fn().mockResolvedValue(undefined) };

    responseService = new ResponseService(
      new InferenceRequestService(deploymentResolverService as unknown as DeploymentResolverService),
      relayProxyService as unknown as RelayProxyService
    );
  });

  it('resolves the model for the responses operation, and maps the request but not the answer', async () => {
    await respond(RESPONSE_REQUEST);

    const [call] = relayProxyService.proxy.mock.calls[0] as [IProxiedCall];

    expect(JSON.parse(call.upstreamBody.toString())).toEqual({ ...RESPONSE_REQUEST, mapped: true });
    expect(call.mapBody).toBeUndefined();
    expect(call.mapChunk).toBeUndefined();

    expect(deploymentResolverService.resolve).toHaveBeenCalledWith('chat-8b', BackendOperation.RESPONSES);
  });

  it.each([
    [true, true],
    [false, false],
    [null, false],
  ])('hands the proxy a request asking for stream %s as streaming %s', async (stream, streaming) => {
    await respond({ ...RESPONSE_REQUEST, stream });

    expect(relayProxyService.proxy).toHaveBeenCalledWith(expect.objectContaining({ streaming }));
  });

  it.each([
    ['previous_response_id', 'resp_1'],
    ['conversation', 'conv_1'],
    ['conversation', { id: 'conv_1' }],
    ['background', true],
    ['store', true],
  ])('refuses %s set to %j, naming it', async (parameter, value) => {
    const { status, error } = await refusalOf({ ...RESPONSE_REQUEST, [parameter]: value });

    expect(status).toBe(HttpStatus.BAD_REQUEST);
    expect(error).toMatchObject({
      type: 'invalid_request_error',
      code: 'unsupported_parameter',
      param: parameter,
      message: `The parameter '${parameter}' is not supported because the gateway does not store responses.`,
    });
    expect(deploymentResolverService.resolve).not.toHaveBeenCalled();
  });

  it('refuses an input item that references a stored one, naming input', async () => {
    const { status, error } = await refusalOf({
      model: 'chat-8b',
      input: [
        { role: 'user', content: 'hi' },
        { type: 'item_reference', id: 'msg_1' },
      ],
    });

    expect(status).toBe(HttpStatus.BAD_REQUEST);
    expect(error).toMatchObject({ code: 'unsupported_parameter', param: 'input' });
    expect(deploymentResolverService.resolve).not.toHaveBeenCalled();
  });

  it('serves a request that turns every stored feature off', async () => {
    await respond({
      ...RESPONSE_REQUEST,
      previous_response_id: null,
      conversation: null,
      background: false,
      store: false,
    });

    expect(relayProxyService.proxy).toHaveBeenCalledOnce();
  });

  it('refuses a streamed request to a backend whose responses do not stream', async () => {
    deploymentResolverService.resolve.mockResolvedValue({ resolved: resolvedWith(StreamDialect.NONE), refusal: null });

    const { status, error } = await refusalOf({ ...RESPONSE_REQUEST, stream: true });

    expect(status).toBe(HttpStatus.BAD_REQUEST);
    expect(error.param).toBe('stream');
    expect(relayProxyService.proxy).not.toHaveBeenCalled();
  });
});
