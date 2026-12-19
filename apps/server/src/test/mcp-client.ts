import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { McpServer } from '@modelcontextprotocol/server';

import { ApiKey } from '@/core/api-key/entities/api-key.entity';

import { McpToolProvider } from '@/mcp/registration/mcp-tool-provider';

/** About 25,000 tokens, which an agent reads whole. */
export const ANSWER_MAX_LENGTH = 100_000;

export interface IToolAnswer {
  /** The structured answer, which the client has checked against the tool's output schema. */
  result?: unknown;

  /** The first block, the JSON copy of `result` or a text answer's header. */
  json?: unknown;

  /** The second block of a text answer, after its JSON header. */
  text?: string;

  error?: string;
  length: number;
}

export class McpTestClient {
  readonly client = new Client({ name: 'test', version: '1' });

  async connect(server: McpServer): Promise<this> {
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

    await server.connect(serverTransport);
    await this.client.connect(clientTransport);

    // The client checks a tool's structured answer only once it has listed the tool's output schema.
    await this.client.listTools();

    return this;
  }

  connectProviders(providers: McpToolProvider[], caller: ApiKey): Promise<this> {
    const server = new McpServer({ name: 'test', version: '1' });

    for (const provider of providers) {
      provider.register(server, caller);
    }

    return this.connect(server);
  }

  async call(name: string, args: Record<string, unknown> = {}): Promise<IToolAnswer> {
    const answer = await this.client.callTool({ name, arguments: args });
    const [first, body] = answer.content.map(content => (content.type === 'text' ? content.text : ''));
    const textLength = answer.content.reduce(
      (sum, content) => sum + (content.type === 'text' ? content.text.length : 0),
      0
    );
    const length = Math.max(textLength, JSON.stringify(answer.structuredContent ?? null).length);

    if (answer.isError === true) {
      return { error: first, length };
    }

    return answer.content.length > 1
      ? { result: answer.structuredContent, json: this.parse(first), text: body, length }
      : { result: answer.structuredContent, json: this.parse(first), length };
  }

  private parse(text: string): unknown {
    return JSON.parse(text);
  }
}
