import { NodeStreamableHTTPServerTransport } from '@modelcontextprotocol/node';
import {
  All,
  Controller,
  InternalServerErrorException,
  Logger,
  MethodNotAllowedException,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';

import { IMcpKeyRequest } from './auth/mcp-key.guard';
import { EntryPoint } from '@/entry-point/entry-point.decorator';

import { McpEntryPointService } from './mcp-entry-point.service';
import { McpServerService } from './mcp-server.service';

import { MCP_ROUTE } from './mcp-routes';

export const MCP_METHOD_MESSAGE = 'This server is stateless. Send each message as POST.';

/**
 * Streamable HTTP, stateless: each POST answers its own messages as JSON, and no stream outlives the request. The
 * entry point's key guard has verified the caller's key before either handler runs.
 */
@EntryPoint(McpEntryPointService)
@Controller(MCP_ROUTE)
export class McpController {
  private readonly logger = new Logger(McpController.name);

  constructor(private readonly mcpServerService: McpServerService) {}

  // The transport validates each JSON-RPC message, and the server each tool's arguments against its schema.
  @Post()
  async handle(@Req() req: Request & IMcpKeyRequest, @Res() res: Response): Promise<void> {
    const caller = req.mcpApiKey;

    if (caller === undefined) {
      this.logger.error('handle(): A request reached the MCP server without a verified key');

      throw new InternalServerErrorException();
    }

    const server = this.mcpServerService.createServer(caller);
    const transport = new NodeStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });

    res.on('close', () => {
      void transport.close();
      void server.close();
    });

    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  }

  /** Refuses the standalone stream and session delete, which a stateless server has no use for. */
  @All()
  refuse(): never {
    throw new MethodNotAllowedException(MCP_METHOD_MESSAGE);
  }
}
