import { NestExpressApplication } from '@nestjs/platform-express';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ApiKeyType, UserRoleId } from '@libs/dto';

import { createApiKey } from '../../clients/api-key.client';
import { callTool, initializeMcp } from '../../clients/mcp.client';
import { login } from '../../clients/user.client';
import { createTestUser } from '../../factories/user.factory';
import { bootstrapApp } from '../../setup';

const LIMIT = 4;
const ADDRESS_LIMIT = 13;
const WRITE_LIMIT = 1;

const UNKNOWN_KEY = 'mfk_000000000000000000000000_wrong';

// Lowering the MCP budget changes what every MCP call answers, so this file owns its app.
describe('MCP throttle (integration, serial)', () => {
  let app: NestExpressApplication;
  let firstKey: string;
  let secondKey: string;
  let writeKey: string;

  beforeAll(async () => {
    process.env.MCP_RATE_LIMIT_MAX_REQUESTS = `${LIMIT}`;
    process.env.MCP_RATE_LIMIT_MAX_REQUESTS_PER_ADDRESS = `${ADDRESS_LIMIT}`;
    process.env.MCP_WRITE_MAX_REQUESTS = `${WRITE_LIMIT}`;

    app = await bootstrapApp();

    const admin = await createTestUser(app, { roleIds: [UserRoleId.SYSTEM_ADMIN] });
    const adminToken = await login(app, admin.email);
    const issue = async (type = ApiKeyType.FLEET_READ) =>
      String((await createApiKey(app, adminToken, { name: `key-${randomUUID()}`, type }).expect(201)).body.token);

    firstKey = await issue();
    secondKey = await issue();
    writeKey = await issue(ApiKeyType.FLEET_WRITE);
  });

  afterAll(async () => {
    await app.close();
  });

  it('budgets each key on its own, and says the limit and how long to wait', async () => {
    for (let index = 0; index < LIMIT; index++) {
      await initializeMcp(app, firstKey).expect(200);
    }

    const throttled = await initializeMcp(app, firstKey).expect(429);

    expect(throttled.body.error.message).toMatch(
      /^Too many requests\. Each key can make 4 requests every 60 seconds\. Retry in \d+ seconds?\.$/
    );

    await initializeMcp(app, secondKey).expect(200);
  });

  it('budgets each key its writes, and keeps answering its reads once writes are spent', async () => {
    const write = () => callTool(app, writeKey, 'set_deployment_enabled', { deploymentId: 999_999_999, enabled: true });

    expect((await write()).error).toBe('This deployment does not exist');
    expect((await write()).error).toMatch(
      /^Too many requests\. Each key making changes can make 1 requests every 60 seconds\. Retry in \d+ seconds?\.$/
    );
    expect((await callTool(app, writeKey, 'get_fleet_overview')).error).toBeUndefined();
  });

  it('bounds an address presenting keys that never verify', async () => {
    const statuses: number[] = [];

    for (let index = 0; index < ADDRESS_LIMIT; index++) {
      statuses.push((await initializeMcp(app, UNKNOWN_KEY)).status);
    }

    const throttled = await initializeMcp(app, UNKNOWN_KEY).expect(429);

    expect(statuses).toContain(401);
    expect(throttled.body.error.message).toContain(`Each address can make ${ADDRESS_LIMIT} requests`);
  });
});
