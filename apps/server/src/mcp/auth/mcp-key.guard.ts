import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import type { Response } from 'express';

import { ApiKeyType, UserRoleId } from '@libs/dto';

import { ApiKey } from '@/core/api-key/entities/api-key.entity';

import { ApiKeyService } from '@/core/api-key/api-key.service';

export const MCP_KEY_REFUSED_MESSAGE =
  'Use an active agent access API key owned by a system admin. Manage keys in the console.';

export interface IMcpKeyRequest {
  headers: Record<string, string | string[] | undefined>;
  mcpApiKey?: ApiKey;
}

/** The owner's role is read on every request, so a demoted owner's key stops working at once. */
@Injectable()
export class McpKeyGuard implements CanActivate {
  constructor(private readonly apiKeyService: ApiKeyService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<IMcpKeyRequest>();
    const apiKey = await this.apiKeyService.verifyAuthorization(req.headers.authorization, {
      types: [ApiKeyType.FLEET_READ, ApiKeyType.FLEET_WRITE],
      ownerRole: UserRoleId.SYSTEM_ADMIN,
    });

    if (!apiKey) {
      context.switchToHttp().getResponse<Response>().setHeader('WWW-Authenticate', 'Bearer');

      throw new UnauthorizedException(MCP_KEY_REFUSED_MESSAGE);
    }

    req.mcpApiKey = apiKey;

    return true;
  }
}
