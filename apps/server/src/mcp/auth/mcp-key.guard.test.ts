import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiKeyType, UserRoleId } from '@libs/dto';

import { IMcpKeyRequest, MCP_KEY_REFUSED_MESSAGE, McpKeyGuard } from './mcp-key.guard';

import { ApiKeyService } from '@/core/api-key/api-key.service';

import { buildApiKey } from '@/test/api-key.factory';

const TOKEN = `mfk_${'a'.repeat(24)}_secret`;

describe('McpKeyGuard', () => {
  let verifyAuthorization: ReturnType<typeof vi.fn>;
  let setHeader: ReturnType<typeof vi.fn>;
  let guard: McpKeyGuard;

  const contextFor = (req: IMcpKeyRequest): ExecutionContext =>
    ({
      switchToHttp: () => ({ getRequest: () => req, getResponse: () => ({ setHeader }) }),
    }) as unknown as ExecutionContext;

  beforeEach(() => {
    verifyAuthorization = vi.fn().mockResolvedValue(buildApiKey());
    setHeader = vi.fn();
    guard = new McpKeyGuard({ verifyAuthorization } as unknown as ApiKeyService);
  });

  it('asks for a fleet-read or fleet-write key whose owner is a system admin now, and hangs it on the request', async () => {
    const req: IMcpKeyRequest = { headers: { authorization: `Bearer ${TOKEN}` } };

    expect(await guard.canActivate(contextFor(req))).toBe(true);
    expect(verifyAuthorization).toHaveBeenCalledWith(`Bearer ${TOKEN}`, {
      types: [ApiKeyType.FLEET_READ, ApiKeyType.FLEET_WRITE],
      ownerRole: UserRoleId.SYSTEM_ADMIN,
    });
    expect(req.mcpApiKey).toEqual(buildApiKey());
  });

  it('refuses a key the service rejects, and names the scheme', async () => {
    verifyAuthorization.mockResolvedValue(null);

    await expect(guard.canActivate(contextFor({ headers: { authorization: `Bearer ${TOKEN}` } }))).rejects.toThrow(
      new UnauthorizedException(MCP_KEY_REFUSED_MESSAGE)
    );
    expect(setHeader).toHaveBeenCalledWith('WWW-Authenticate', 'Bearer');
  });
});
