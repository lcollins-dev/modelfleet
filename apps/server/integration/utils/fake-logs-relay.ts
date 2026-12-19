import { IncomingMessage, Server, ServerResponse, createServer } from 'node:http';
import { AddressInfo } from 'node:net';

import { RELAY_TAIL_COMPLETE_HEADER } from '@libs/agent-protocol';

export const RELAY_TOKEN = 'a-relay-token-long-enough-for-the-schema';

/** Plays the node agent's relay serving one instance's output: the tail, then the end of the container. */
export class FakeLogsRelay {
  readonly urls: string[] = [];

  private readonly server: Server;

  constructor(private readonly output: string) {
    this.server = createServer((incoming: IncomingMessage, response: ServerResponse) => {
      this.urls.push(incoming.url ?? '');

      if (incoming.headers.authorization !== `Bearer ${RELAY_TOKEN}`) {
        response.writeHead(401).end();

        return;
      }

      response.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', [RELAY_TAIL_COMPLETE_HEADER]: 'true' });
      response.end(this.output);
    });
  }

  get url(): string {
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  listen(): Promise<void> {
    return new Promise(resolve => this.server.listen(0, resolve));
  }

  close(): Promise<void> {
    return new Promise(resolve => {
      this.server.closeAllConnections();
      this.server.close(() => resolve());
    });
  }
}
