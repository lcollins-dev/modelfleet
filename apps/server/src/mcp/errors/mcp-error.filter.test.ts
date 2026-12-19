import { ArgumentsHost, InternalServerErrorException, Logger, UnauthorizedException } from '@nestjs/common';
import { ThrottlerException } from '@nestjs/throttler';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { MCP_SERVER_ERROR_MESSAGE, McpErrorFilter } from './mcp-error.filter';

describe('McpErrorFilter', () => {
  let response: {
    headersSent: boolean;
    status: ReturnType<typeof vi.fn>;
    json: ReturnType<typeof vi.fn>;
    end: ReturnType<typeof vi.fn>;
  };
  let host: ArgumentsHost;

  beforeEach(() => {
    response = { headersSent: false, status: vi.fn(), json: vi.fn(), end: vi.fn() };
    response.status.mockReturnValue(response);
    host = { switchToHttp: () => ({ getResponse: () => response }) } as unknown as ArgumentsHost;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    ['a refused key', new UnauthorizedException('No key'), 401, 'No key'],
    [
      'a throttle',
      new ThrottlerException('Too many requests. Wait 3 seconds.'),
      429,
      'Too many requests. Wait 3 seconds.',
    ],
  ])('answers %s as a JSON-RPC error under its status', (_name, exception, status, message) => {
    new McpErrorFilter().catch(exception, host);

    expect(response.status).toHaveBeenCalledWith(status);
    expect(response.json).toHaveBeenCalledWith({ jsonrpc: '2.0', error: { code: -32000, message }, id: null });
  });

  it.each([
    ['a server error', new InternalServerErrorException('pool exhausted')],
    ['any other failure', new Error('connection to 192.0.2.1 refused')],
  ])('answers %s generically, logging the detail', (_name, exception) => {
    const logged = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

    new McpErrorFilter().catch(exception, host);

    expect(response.status).toHaveBeenCalledWith(500);
    expect(response.json).toHaveBeenCalledWith({
      jsonrpc: '2.0',
      error: { code: -32000, message: MCP_SERVER_ERROR_MESSAGE },
      id: null,
    });
    expect(logged).toHaveBeenCalledWith({ error: exception }, expect.any(String));
  });

  it('ends a response the transport has already started, rather than writing a second', () => {
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    response.headersSent = true;

    new McpErrorFilter().catch(new Error('stream broke'), host);

    expect(response.end).toHaveBeenCalled();
    expect(response.json).not.toHaveBeenCalled();
  });
});
