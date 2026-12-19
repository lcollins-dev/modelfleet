import { ArgumentsHost, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import type { Response } from 'express';

export const MCP_SERVER_ERROR_MESSAGE = 'Modelfleet could not answer. Retry, then check server logs if it still fails.';

/** JSON-RPC's own code, which an MCP client reads where no message id could be answered. */
const SERVER_ERROR_CODE = -32000;

interface IMcpRefusal {
  status: number;
  code: number;
  message: string;
}

/**
 * Answers a refusal from outside the transport - a key the guard refused or a throttle - as a JSON-RPC error under the
 * HTTP status. A server failure is logged and answered generically, so no detail reaches the agent.
 */
export class McpErrorFilter implements ExceptionFilter {
  private readonly logger = new Logger(McpErrorFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();
    const refusal = this.refusalOf(exception);

    if (refusal.status >= HttpStatus.INTERNAL_SERVER_ERROR) {
      this.logger.error({ error: exception }, 'catch(): An MCP request failed');
    }

    if (response.headersSent) {
      response.end();

      return;
    }

    response
      .status(refusal.status)
      .json({ jsonrpc: '2.0', error: { code: refusal.code, message: refusal.message }, id: null });
  }

  private refusalOf(exception: unknown): IMcpRefusal {
    if (exception instanceof HttpException && exception.getStatus() < HttpStatus.INTERNAL_SERVER_ERROR) {
      return { status: exception.getStatus(), code: SERVER_ERROR_CODE, message: exception.message };
    }

    return { status: HttpStatus.INTERNAL_SERVER_ERROR, code: SERVER_ERROR_CODE, message: MCP_SERVER_ERROR_MESSAGE };
  }
}
