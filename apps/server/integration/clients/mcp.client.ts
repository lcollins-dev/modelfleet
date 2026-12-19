import { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';

import { authHeaders } from '../utils/auth';

const MCP_HEADERS = { Accept: 'application/json, text/event-stream' };

export const postMcp = (app: NestExpressApplication, token: string | null, body: Record<string, unknown>) =>
  request(app.getHttpServer())
    .post('/mcp')
    .set({ ...MCP_HEADERS, ...(token === null ? {} : authHeaders(token)) })
    .send({ jsonrpc: '2.0', id: 1, ...body });

export const initializeMcp = (app: NestExpressApplication, token: string | null) =>
  postMcp(app, token, {
    method: 'initialize',
    params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'int', version: '1' } },
  });

export const callTool = async (
  app: NestExpressApplication,
  token: string,
  name: string,
  args: Record<string, unknown> = {}
) => {
  const response = await postMcp(app, token, { method: 'tools/call', params: { name, arguments: args } }).expect(200);
  const { content, structuredContent, isError } = response.body.result;
  const first: string = content[0].text;
  const body: string | undefined = content[1]?.text;

  return isError
    ? { result: undefined, json: undefined, text: undefined, error: first }
    : { result: structuredContent, json: JSON.parse(first), text: body, error: undefined };
};
